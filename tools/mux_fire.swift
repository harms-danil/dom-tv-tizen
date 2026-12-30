// Вшивает звук камина в ролик: телевизор не может играть <video> и отдельный <audio> одновременно.
// Звук повторяется по кругу на всю длину видео. Выход — MP4 (H.264 + AAC), 1280×720.
//
//   swift tools/mux_fire.swift <видео.mp4> <звук.wav> <выход.mp4>
import AVFoundation
import Foundation

let args = CommandLine.arguments
guard args.count == 4 else {
    print("использование: swift mux_fire.swift <видео.mp4> <звук.wav> <выход.mp4>")
    exit(2)
}
let videoURL = URL(fileURLWithPath: args[1])
let audioURL = URL(fileURLWithPath: args[2])
let outURL = URL(fileURLWithPath: args[3])

let video = AVURLAsset(url: videoURL)
let audio = AVURLAsset(url: audioURL)

func fail(_ msg: String) -> Never { print("ошибка: \(msg)"); exit(1) }

let sem = DispatchSemaphore(value: 0)
Task {
    do {
        guard let vTrack = try await video.loadTracks(withMediaType: .video).first else { fail("нет видеодорожки") }
        guard let aTrack = try await audio.loadTracks(withMediaType: .audio).first else { fail("нет звуковой дорожки") }
        let vDur = try await video.load(.duration)
        let aDur = try await audio.load(.duration)
        let transform = try await vTrack.load(.preferredTransform)

        let comp = AVMutableComposition()
        guard let cv = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid),
              let ca = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
        else { fail("не создать дорожки") }
        try cv.insertTimeRange(CMTimeRange(start: .zero, duration: vDur), of: vTrack, at: .zero)
        cv.preferredTransform = transform

        var t = CMTime.zero
        while t < vDur {
            let left = CMTimeSubtract(vDur, t)
            let piece = CMTimeCompare(aDur, left) <= 0 ? aDur : left
            try ca.insertTimeRange(CMTimeRange(start: .zero, duration: piece), of: aTrack, at: t)
            t = CMTimeAdd(t, piece)
        }

        unlink(outURL.path)   // не removeItem: тот удалил бы и папку, если вместо файла указали её
        guard let exp = AVAssetExportSession(asset: comp, presetName: AVAssetExportPreset1280x720) else { fail("нет экспорта") }
        exp.outputURL = outURL
        exp.outputFileType = .mp4
        exp.shouldOptimizeForNetworkUse = true
        await exp.export()
        if exp.status != .completed { fail(exp.error?.localizedDescription ?? "экспорт не завершён") }
        print("готово: \(outURL.path)")
    } catch {
        fail(error.localizedDescription)
    }
    sem.signal()
}
sem.wait()
