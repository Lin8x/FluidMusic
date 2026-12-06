import AVFoundation
import AVKit
import Combine
import MediaPlayer
import Observation
import SwiftUI

/// Playback with AVQueuePlayer: background audio, Now Playing on the lock
/// screen, remote commands (headphones, Control Center, CarPlay), and the
/// system route picker for AirPlay and Bluetooth ("Play on").
@MainActor
@Observable
final class Player {
    var queue: [Track] = []
    var index = -1
    var playing = false
    var position: Double = 0
    var duration: Double = 0
    var shuffle = false
    var repeatMode = 0 // 0 off, 1 all, 2 one

    @ObservationIgnored private let player = AVQueuePlayer()
    @ObservationIgnored private weak var app: AppModel?
    /// Set by the app: routes controls to another device during "Play on".
    @ObservationIgnored weak var remote: RemoteEngine?
    @ObservationIgnored weak var discovery: DiscoveryEngine?
    @ObservationIgnored private var timeObserver: Any?
    @ObservationIgnored private var fallbackTried = Set<Int64>()
    @ObservationIgnored private var order: [Int] = []

    var current: Track? { queue.indices.contains(index) ? queue[index] : nil }

    init(app: AppModel) {
        self.app = app
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, policy: .longFormAudio)
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.5, preferredTimescale: 600), queue: .main) { [weak self] t in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.position = t.seconds.isFinite ? t.seconds : 0
                if let d = self.player.currentItem?.duration.seconds, d.isFinite, d > 0 { self.duration = d }
                self.playing = self.player.rate > 0
            }
        }
        NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.advance(auto: true) }
        }
        NotificationCenter.default.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.fallback() }
        }
        setUpRemoteCommands()
    }

    private func url(_ t: Track, forceTranscode: Bool = false) -> URL? {
        guard let app, let api = app.api else { return nil }
        if let e = t.external { return api.externalStreamURL(e) }
        let q = forceTranscode ? "High" : app.settings.streamQ
        return api.streamURL(t.id, quality: q, canTranscode: app.health?.transcoding ?? false)
    }

    private func load(_ autoplay: Bool = true) {
        guard let t = current, let u = url(t) else {
            player.removeAllItems()
            playing = false
            return
        }
        let item = AVPlayerItem(url: u)
        player.removeAllItems()
        player.insert(item, after: nil)
        duration = Double(t.duration_ms) / 1000
        position = 0
        discovery?.recordPlay(t)
        remote?.report()
        // Watch for formats AVFoundation can't play (e.g. Opus): ask the server for AAC.
        Task { [weak self] in
            for await status in item.publisher(for: \.status).values {
                if status == .failed { await MainActor.run { self?.fallback() } }
                if status != .unknown { break }
            }
        }
        if autoplay {
            try? AVAudioSession.sharedInstance().setActive(true)
            player.play()
        }
        updateNowPlaying()
    }

    private func fallback() {
        guard let t = current, t.external == nil, let app, app.health?.transcoding == true, fallbackTried.insert(t.id).inserted,
              let u = url(t, forceTranscode: true) else {
            if let t = current { app?.showToast("Can't play \(t.displayTitle)") }
            return
        }
        let at = player.currentTime()
        player.removeAllItems()
        player.insert(AVPlayerItem(url: u), after: nil)
        player.seek(to: at)
        player.play()
    }

    /// The device being controlled, unless this call came from it.
    private func routed(_ fromRemote: Bool) -> RemoteEngine? {
        guard !fromRemote, let r = remote, r.target != nil else { return nil }
        return r
    }

    func play(_ list: [Track], start: Int = 0, fromRemote: Bool = false) {
        guard !list.isEmpty else { return }
        if let r = routed(fromRemote) { return r.load(list, start: start) }
        queue = list
        fallbackTried = []
        index = min(max(0, start), list.count - 1)
        order = Array(list.indices)
        if shuffle { reshuffle() }
        load()
    }

    func shufflePlay(_ list: [Track]) {
        shuffle = true
        play(list, start: Int.random(in: 0..<max(1, list.count)))
    }

    private func reshuffle() {
        var rest = queue.indices.filter { $0 != index }.shuffled()
        rest.insert(index, at: 0)
        order = rest
    }

    func toggle(fromRemote: Bool = false) {
        if let r = routed(fromRemote) { return r.send(["action": (r.targetState?.playing ?? false) ? "pause" : "play"]) }
        if player.rate > 0 { player.pause() } else {
            if player.currentItem == nil { load() } else { player.play() }
        }
        playing = player.rate > 0
        updateNowPlaying()
    }

    private func advance(auto: Bool) {
        if auto && repeatMode == 2 {
            player.seek(to: .zero)
            player.play()
            return
        }
        guard let pos = order.firstIndex(of: index) else { return }
        if pos + 1 < order.count {
            index = order[pos + 1]
        } else if repeatMode == 1 {
            index = order[0]
        } else {
            player.pause()
            playing = false
            return
        }
        load()
    }

    func next(fromRemote: Bool = false) {
        if let r = routed(fromRemote) { return r.send(["action": "next"]) }
        advance(auto: false)
    }

    func previous(fromRemote: Bool = false) {
        if let r = routed(fromRemote) { return r.send(["action": "previous"]) }
        if position > 3 {
            player.seek(to: .zero)
            return
        }
        guard let pos = order.firstIndex(of: index) else { return }
        if pos > 0 { index = order[pos - 1] } else if repeatMode != 0 { index = order[order.count - 1] }
        load()
    }

    func seek(_ seconds: Double, fromRemote: Bool = false) {
        if let r = routed(fromRemote) { return r.send(["action": "seek", "position_ms": Int64(seconds * 1000)]) }
        player.seek(to: CMTime(seconds: seconds, preferredTimescale: 600))
        position = seconds
    }

    func toggleShuffle() {
        shuffle.toggle()
        if shuffle { reshuffle() } else { order = Array(queue.indices) }
    }

    func cycleRepeat() { repeatMode = (repeatMode + 1) % 3 }

    func playNext(_ t: Track) {
        if queue.isEmpty { return play([t]) }
        queue.append(t)
        let newIndex = queue.count - 1
        if let pos = order.firstIndex(of: index) { order.insert(newIndex, at: pos + 1) } else { order.append(newIndex) }
        app?.showToast("\(t.displayTitle) plays next")
    }

    func addToQueue(_ t: Track) {
        if queue.isEmpty { return play([t]) }
        queue.append(t)
        order.append(queue.count - 1)
        app?.showToast("Added \(t.displayTitle) to the queue")
    }

    func jump(to i: Int) {
        guard queue.indices.contains(i) else { return }
        index = i
        load()
    }

    /// In decoy mode, songs outside the decoy leave the queue (and stop if playing).
    func restrict(to visible: (Track) -> Bool) {
        guard !queue.allSatisfy(visible) else { return }
        if let t = current, !visible(t) {
            player.removeAllItems()
            queue = []
            order = []
            index = -1
            playing = false
            return
        }
        let cur = current
        queue = queue.filter(visible)
        order = Array(queue.indices)
        index = cur.flatMap { c in queue.firstIndex { $0.id == c.id } } ?? 0
    }

    // MARK: lock screen and remote commands

    private func setUpRemoteCommands() {
        let c = MPRemoteCommandCenter.shared()
        c.playCommand.addTarget { [weak self] _ in MainActor.assumeIsolated { self?.toggle() }; return .success }
        c.pauseCommand.addTarget { [weak self] _ in MainActor.assumeIsolated { self?.toggle() }; return .success }
        c.togglePlayPauseCommand.addTarget { [weak self] _ in MainActor.assumeIsolated { self?.toggle() }; return .success }
        c.nextTrackCommand.addTarget { [weak self] _ in MainActor.assumeIsolated { self?.next() }; return .success }
        c.previousTrackCommand.addTarget { [weak self] _ in MainActor.assumeIsolated { self?.previous() }; return .success }
        c.changePlaybackPositionCommand.addTarget { [weak self] e in
            if let e = e as? MPChangePlaybackPositionCommandEvent { MainActor.assumeIsolated { self?.seek(e.positionTime) } }
            return .success
        }
    }

    private func updateNowPlaying() {
        guard let t = current else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: t.displayTitle,
            MPMediaItemPropertyArtist: t.displayArtist,
            MPMediaItemPropertyPlaybackDuration: Double(t.duration_ms) / 1000,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: position,
            MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0,
        ]
        if let album = t.album { info[MPMediaItemPropertyAlbumTitle] = album }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        if let u = app?.api?.coverURL(t.id) {
            Task {
                guard let (data, _) = try? await URLSession.shared.data(from: u), let img = UIImage(data: data) else { return }
                var withArt = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? info
                withArt[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: img.size) { _ in img }
                MPNowPlayingInfoCenter.default().nowPlayingInfo = withArt
            }
        }
    }
}

/// The system route picker: AirPlay speakers and TVs, Bluetooth, and this device.
struct RoutePicker: UIViewRepresentable {
    var tint: Color

    func makeUIView(context: Context) -> AVRoutePickerView {
        let v = AVRoutePickerView()
        v.prioritizesVideoDevices = false
        v.tintColor = UIColor(tint)
        return v
    }

    func updateUIView(_ v: AVRoutePickerView, context: Context) { v.tintColor = UIColor(tint) }
}
