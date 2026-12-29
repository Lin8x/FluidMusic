import AVFoundation
import AVKit
import Combine
import MediaPlayer
import Observation
import SwiftUI

/// Playback with AVQueuePlayer: background audio, Now Playing on the lock
/// screen, remote commands (headphones, Control Center, CarPlay), and the
/// system route picker for AirPlay and Bluetooth ("Play on").
///
/// Same behaviour as the web player (apps/desktop/src/lib/player.ts):
/// - Gapless: the next song is queued in the AVQueuePlayer ahead of time, so
///   it starts the moment this one ends.
/// - Crossfade: the volume fades out over the last seconds of a song and the
///   next one fades in (podcasts never fade). Pressing a song, Next or Back
///   does the same, faster.
/// - Even out volume: each song's ReplayGain, never above full volume.
/// - Podcasts: their own speed, −15/+30 s, resume where you left off, and
///   progress saved (and synced) on pause, at the end and every 30 s.
/// - Live radio: no seeking; resuming after a pause rejoins the live stream.
@MainActor
@Observable
final class Player {
    var queue: [Track] = []
    var index = -1
    var playing = false
    var buffering = false
    var position: Double = 0
    var duration: Double = 0
    var shuffle = false
    var repeatMode = 0 // 0 off, 1 all, 2 one

    @ObservationIgnored private let player = AVQueuePlayer()
    @ObservationIgnored private weak var app: AppModel?
    /// Set by the app: routes controls to another device during "Play on".
    @ObservationIgnored weak var remote: RemoteEngine?
    @ObservationIgnored weak var discovery: DiscoveryEngine?
    /// Set by the app: downloads a new song when the queue runs out.
    @ObservationIgnored var nextSong: NextSong?
    @ObservationIgnored private var timeObserver: Any?
    @ObservationIgnored private var fallbackTried = Set<Int64>()
    /// The current online song was already looked into once after failing.
    @ObservationIgnored private var onlineRetried = false
    /// The failed online song the server is being asked about.
    @ObservationIgnored private weak var asked: AVPlayerItem?
    @ObservationIgnored private var order: [Int] = []
    /// Songs played before the current queue, oldest first, so Back can go to them.
    @ObservationIgnored private var earlier: [Track] = []
    /// Where the song you picked is in the play order: what comes before it wasn't played from here.
    @ObservationIgnored private var from = 0
    /// The queue went round from its end to its start, so Back from the first song goes to the last.
    @ObservationIgnored private var looped = false
    /// Counts the queues played, so a download asked for in one doesn't land in another.
    @ObservationIgnored private var session = 0
    /// Similar songs are being picked: more presses of Next wait for them.
    @ObservationIgnored private var picking = false
    /// The queue (see `session`) that ended with only a download to wait for.
    @ObservationIgnored private var waiting: Int?
    /// The item playing now and the track it belongs to.
    @ObservationIgnored private var curItem: AVPlayerItem?
    @ObservationIgnored private var loadedTrack: Track?
    /// The next item, queued ahead in the AVQueuePlayer (gapless), and its queue index.
    @ObservationIgnored private var nextItem: AVPlayerItem?
    @ObservationIgnored private var nextIndex: Int?
    /// Volume factor from a crossfade (1 = none).
    @ObservationIgnored private var fade: Double = 1
    @ObservationIgnored private var fadeTask: Task<Void, Never>?
    /// When fading out: how long the next song fades in for.
    @ObservationIgnored private var fadeInLength: Double = 0
    /// You pressed another song: this one fades out first, then `leavingTo` changes to it.
    @ObservationIgnored private var leaving: Task<Void, Never>?
    @ObservationIgnored private var leavingTo: (() -> Void)?
    /// Volume factor while `leaving` (1 = none).
    @ObservationIgnored private var leaveGain: Double = 1
    @ObservationIgnored private var lastProgressKey = ""
    @ObservationIgnored private var lastProgressAt = Date.distantPast
    /// Decides when a play counts for listening history and Rewind (same rule as the other apps).
    @ObservationIgnored private lazy var listen = ListenTracker(
        now: { Int64(Date().timeIntervalSince1970 * 1000) },
        counted: { [weak self] t, at, ms in self?.countPlay(t, at: at, ms: ms) },
        played: { [weak self] id, ms in
            self?.app?.update { d in
                guard let l = setPlayed(d.history, id, ms) else { return d }
                var c = d
                c.history = l
                return c
            }
        }
    )

    var current: Track? { queue.indices.contains(index) ? queue[index] : nil }
    /// Live radio: no seeking, no next song ahead.
    var isLive: Bool { current?.radio != nil }
    /// A podcast episode: speed and skip buttons.
    var isPodcast: Bool { current?.podcast != nil }
    var podcastSpeed: Double { app?.settings.podcastSpeed ?? 1 }

    init(app: AppModel) {
        self.app = app
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, policy: .longFormAudio)
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.25, preferredTimescale: 600), queue: .main) { [weak self] t in
            MainActor.assumeIsolated { self?.tick(t) }
        }
        NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: nil, queue: .main) { [weak self] note in
            let item = note.object as? AVPlayerItem
            MainActor.assumeIsolated { self?.ended(item) }
        }
        NotificationCenter.default.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: nil, queue: .main) { [weak self] note in
            let item = note.object as? AVPlayerItem
            MainActor.assumeIsolated {
                guard let self, let item, item === self.curItem else { return }
                self.fallback()
            }
        }
        setUpRemoteCommands()
    }

    private func countPlay(_ t: Track, at: Int64, ms: Int64) -> String? {
        guard let app, app.active != nil, !app.inDecoy else { return nil }
        let e = entryFor(t, at: at, msPlayed: ms)
        app.update { d in
            var c = d
            c.history = addEntry(d.history, e, clearedAt: d.history_cleared_at ?? 0)
            return c
        }
        return e.id
    }

    private func tick(_ t: CMTime) {
        position = t.seconds.isFinite ? t.seconds : 0
        if !isLive, let d = curItem?.duration.seconds, d.isFinite, d > 0 { duration = d }
        let was = playing
        playing = player.rate > 0
        if playing {
            if !listen.isFor(current) { listen.start(current) }
            listen.progress(position, duration)
        } else if was {
            listen.pause()
        }
        buffering = player.timeControlStatus == .waitingToPlayAtSpecifiedRate
        applyVolume()
        applyRate()
        saveProgressSoon()
        plan()
    }

    // MARK: loading

    private func url(_ t: Track, forceTranscode: Bool = false) -> URL? {
        guard let app, let api = app.api else { return nil }
        if let r = t.radio { return api.radioStreamURL(r.id) }
        if let p = t.podcast { return api.podcastStreamURL(p.id) }
        if let e = t.external { return api.externalStreamURL(e) }
        if !forceTranscode, let f = app.downloads.file(app.downloadServer, t) { return f }
        let q = forceTranscode ? "High" : app.settings.streamQ
        return api.streamURL(t.id, quality: q, canTranscode: app.health?.transcoding ?? false)
    }

    private func makeItem(_ u: URL) -> AVPlayerItem {
        let item = AVPlayerItem(url: u)
        // Keeps voices natural at podcast speeds.
        item.audioTimePitchAlgorithm = .timeDomain
        return item
    }

    private func load(_ autoplay: Bool = true) {
        cancelFade()
        // Remember how far you got in the episode that's being replaced.
        if let old = loadedTrack, old.podcast != nil { saveProgress(old, done: false, now: true) }
        nextItem = nil
        nextIndex = nil
        guard let t = current, let u = url(t) else {
            player.removeAllItems()
            curItem = nil
            loadedTrack = nil
            playing = false
            updateNowPlaying()
            return
        }
        let item = makeItem(u)
        player.removeAllItems()
        player.insert(item, after: nil)
        curItem = item
        loadedTrack = t
        started(t, item)
        if autoplay {
            try? AVAudioSession.sharedInstance().setActive(true)
            player.play()
        }
        updateNowPlaying()
    }

    /// Things to do whenever a new item becomes the current one.
    private func started(_ t: Track, _ item: AVPlayerItem) {
        let resume = resumeAt(t)
        onlineRetried = false
        asked = nil
        position = resume
        duration = t.radio != nil ? 0 : Double(t.duration_ms) / 1000
        applyVolume()
        applyRate()
        discovery?.recordPlay(t)
        listen.start(t)
        remote?.report()
        updateCommands()
        updateNowPlaying()
        watch(item, resume: resume)
    }

    /// Watches for formats AVFoundation can't play (e.g. Opus: ask the server for
    /// AAC), and seeks podcasts to where you left off once they're ready.
    private func watch(_ item: AVPlayerItem, resume: Double) {
        if item.status == .readyToPlay {
            if resume > 0 { item.seek(to: CMTime(seconds: resume, preferredTimescale: 600), completionHandler: nil) }
            return
        }
        Task { [weak self] in
            for await status in item.publisher(for: \.status).values {
                if status == .failed {
                    await MainActor.run {
                        guard let self else { return }
                        if item === self.curItem {
                            self.fallback()
                        } else if item === self.nextItem {
                            // A song queued ahead failed: forget it; it loads normally when its turn comes.
                            self.dropNext()
                        }
                    }
                }
                if status == .readyToPlay, resume > 0 {
                    item.seek(to: CMTime(seconds: resume, preferredTimescale: 600), completionHandler: nil)
                }
                if status != .unknown { break }
            }
        }
    }

    private func fallback() {
        guard let t = loadedTrack else { return }
        // A song found online: the server says why it can't play it. If it can
        // after all (the player gave up while the server was still getting it),
        // try again, once.
        if let asked, asked === curItem { return }
        if let e = t.external, let failed = curItem, let api = app?.api, !onlineRetried {
            onlineRetried = true
            asked = failed
            let at = player.currentTime()
            Task { [weak self] in
                let why = await api.whyNotPlaying(e.id)
                guard let self, self.curItem === failed else { return }
                if let why {
                    self.playing = false
                    self.app?.showToast("Can't play \(t.displayTitle): \(why)")
                } else if let u = self.url(t) {
                    self.replay(u, at: at)
                }
            }
            return
        }
        guard t.isLibrary, let app, app.health?.transcoding == true, fallbackTried.insert(t.id).inserted,
              let u = url(t, forceTranscode: true) else {
            playing = false
            app?.showToast(t.radio != nil ? "Can't play \(t.displayTitle) right now" : "Can't play \(t.displayTitle)")
            return
        }
        replay(u, at: player.currentTime())
    }

    /// Loads the current song again from `u` and carries on from `at`.
    private func replay(_ u: URL, at: CMTime) {
        dropNext()
        player.removeAllItems()
        let item = makeItem(u)
        player.insert(item, after: nil)
        curItem = item
        if at.isNumeric, at.seconds > 0 { player.seek(to: at) }
        player.play()
        watch(item, resume: 0)
    }

    // MARK: gapless and crossfade

    /// The queue index that plays after this one ends by itself, if it can be loaded ahead.
    private func upcomingIndex() -> Int? {
        guard repeatMode != 2, let pos = order.firstIndex(of: index) else { return nil }
        var n: Int?
        if pos + 1 < order.count { n = order[pos + 1] } else if repeatMode == 1 { n = order.first }
        guard let n, n != index, queue.indices.contains(n), queue[n].radio == nil else { return nil }
        return n
    }

    /// Called on every position update: queues, schedules or fades to the next item.
    private func plan() {
        guard let t = loadedTrack, t.radio == nil, remote?.target == nil, player.rate > 0, fadeTask == nil, let s = app?.settings else { return }
        let ni = upcomingIndex()
        let next = ni.map { queue[$0] }
        let p = planTransition(TransitionInput(
            position: position, duration: duration, rate: Double(player.rate), crossfade: Double(s.crossfade),
            gapless: s.gapless, hasNext: next != nil, canFade: t.podcast == nil && next?.podcast == nil
        ))
        guard let ni, shouldQueueNext(p, gapless: s.gapless) else { return }
        queueNext(ni)
        if case let .fade(len) = p, nextItem != nil { startFadeOut(len) }
    }

    private func queueNext(_ ni: Int) {
        if nextItem != nil && nextIndex == ni { return }
        dropNext()
        guard let cur = curItem, let u = url(queue[ni]) else { return }
        let item = makeItem(u)
        guard player.canInsert(item, after: cur) else { return }
        player.insert(item, after: cur)
        nextItem = item
        nextIndex = ni
        watch(item, resume: 0)
    }

    /// Takes the queued-ahead item out (the queue changed, or it failed).
    private func dropNext() {
        if let n = nextItem { player.remove(n) }
        nextItem = nil
        nextIndex = nil
        if fadeTask != nil { cancelFade() }
    }

    private func startFadeOut(_ len: Double) {
        fadeTask?.cancel()
        fadeInLength = len
        let start = Date()
        fadeTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                let p = Date().timeIntervalSince(start) / max(0.05, len)
                self.fade = fadeGains(p).out
                self.applyVolume()
                if p >= 1 { return }
                try? await Task.sleep(nanoseconds: 50_000_000)
            }
        }
    }

    private func startFadeIn(_ len: Double) {
        fadeTask?.cancel()
        fade = 0
        applyVolume()
        var start = Date()
        fadeTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                // Still loading: the fade starts once it's heard.
                if self.player.timeControlStatus == .waitingToPlayAtSpecifiedRate { start = Date() }
                let p = Date().timeIntervalSince(start) / max(0.05, len)
                self.fade = fadeGains(p).incoming
                self.applyVolume()
                if p >= 1 {
                    self.fade = 1
                    self.fadeTask = nil
                    return
                }
                try? await Task.sleep(nanoseconds: 50_000_000)
            }
        }
    }

    /// Ends any fade at once, at full volume.
    private func cancelFade() {
        fadeTask?.cancel()
        fadeTask = nil
        fadeInLength = 0
        fade = 1
        applyVolume()
    }

    // MARK: pressing another song while one plays

    /// Runs `move` (which changes the song) with the crossfade: the song playing
    /// fades out quickly, then the new one fades in. At once when crossfade is
    /// off or nothing is sounding.
    private func leave(_ move: @escaping () -> Void) {
        settle()
        let fades = (app?.settings.crossfade ?? 0) > 0 && loadedTrack != nil && loadedTrack?.podcast == nil
            && loadedTrack?.radio == nil && player.currentItem != nil && player.rate > 0
        // Pressed again before the last one was heard: nothing to fade out.
        guard fades, player.timeControlStatus == .playing, player.volume > 0.05 else { return arrive(fades, move) }
        leavingTo = move
        let start = Date()
        let level = leaveGain
        leaving = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                let p = Date().timeIntervalSince(start) / PICK_FADE_OUT
                self.leaveGain = level * fadeGains(p).out
                self.applyVolume()
                if p >= 1 { return self.settle() }
                try? await Task.sleep(nanoseconds: 20_000_000)
            }
        }
    }

    /// Changes the song now if one is on its way out.
    private func settle() {
        guard let move = leavingTo else { return }
        leavingTo = nil
        leaving?.cancel()
        leaving = nil
        // Paused meanwhile (a call): the new song waits too.
        let paused = player.currentItem != nil && player.rate == 0
        arrive(!paused, move)
        if paused { player.pause() }
    }

    private func arrive(_ fades: Bool, _ move: () -> Void) {
        // Silent until the new song's own fade is set, so there's no blip in between.
        if fades { leaveGain = 0 }
        move()
        if fades, let t = loadedTrack, t.podcast == nil, t.radio == nil { startFadeIn(PICK_FADE_IN) }
        leaveGain = 1
        applyVolume()
    }

    /// Your volume (the system's) × ReplayGain × fade, never above 1.
    private func applyVolume() {
        let v = Float(deckVolume(1, gainFactor(loadedTrack, on: app?.settings.normalize ?? false), fade * leaveGain))
        if player.volume != v { player.volume = v }
    }

    /// Podcasts play at their own speed; everything else at 1×.
    private func applyRate() {
        let r = Float(loadedTrack?.podcast != nil ? podcastSpeed : 1)
        if player.defaultRate != r { player.defaultRate = r }
        if player.rate > 0 && player.rate != r { player.rate = r }
    }

    private func ended(_ item: AVPlayerItem?) {
        guard let item, item === curItem else { return }
        let t = loadedTrack
        if let t, t.podcast != nil { saveProgress(t, done: true, now: true) }
        if let t, t.radio != nil {
            playing = false
            app?.showToast("\(t.displayTitle) stopped streaming")
            return
        }
        if repeatMode == 2 { return load() }
        if let n = nextItem, let ni = nextIndex, queue.indices.contains(ni) {
            // The AVQueuePlayer has already moved on to the queued item, with no gap.
            let fadeIn = fadeInLength
            fadeTask?.cancel()
            fadeTask = nil
            fadeInLength = 0
            curItem = n
            nextItem = nil
            nextIndex = nil
            index = ni
            loadedTrack = queue[ni]
            if fadeIn > 0 { startFadeIn(fadeIn) } else { fade = 1 }
            started(queue[ni], n)
            return
        }
        advance(auto: true)
    }

    // MARK: controls

    /// The device being controlled, unless this call came from it.
    private func routed(_ fromRemote: Bool) -> RemoteEngine? {
        guard !fromRemote, let r = remote, r.target != nil else { return nil }
        return r
    }

    func play(_ list: [Track], start: Int = 0, fromRemote: Bool = false) {
        guard !list.isEmpty else { return }
        if let r = routed(fromRemote) { return r.load(list, start: start) }
        // The app opens before this device's own library has started: play as soon as it has.
        if let starting = app?.localStart {
            Task {
                await starting.value
                play(list, start: start, fromRemote: fromRemote)
            }
            return
        }
        settle()
        // Another device's "Play on" seeks or pauses right after: no waiting.
        if fromRemote { begin(list, at: start) } else { leave { self.begin(list, at: start) } }
    }

    private func begin(_ list: [Track], at start: Int) {
        remember(withCurrent: true)
        session += 1
        looped = false
        queue = list
        fallbackTried = []
        index = min(max(0, start), list.count - 1)
        order = Array(list.indices)
        if shuffle { reshuffle() }
        from = order.firstIndex(of: index) ?? 0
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
        // Pausing while a song fades out: the new one waits, paused.
        settle()
        if player.rate > 0 {
            player.pause()
            if let t = loadedTrack, t.podcast != nil { saveProgress(t, done: false, now: true) }
        } else if player.currentItem == nil || isLive {
            // Radio rejoins the live stream instead of playing what was buffered.
            load()
        } else {
            try? AVAudioSession.sharedInstance().setActive(true)
            player.play()
        }
        playing = player.rate > 0
        updateNowPlaying()
    }

    private func advance(auto: Bool) {
        if auto && repeatMode == 2 { return load() }
        guard let pos = order.firstIndex(of: index) else { return }
        if pos + 1 < order.count {
            index = order[pos + 1]
            load()
        } else if repeatMode != 0 {
            startOver()
        } else if leavingTo == nil {
            runOut(auto: auto)
        }
    }

    /// Playing stops at the end of the queue.
    private func stopAtEnd() {
        cancelFade()
        player.pause()
        playing = false
    }

    /// The queue again, from its first song.
    private func startOver() {
        guard let first = order.first else { return }
        looped = true
        index = first
        load()
    }

    /// The queue has no next song: the last one ended (`auto`), or you pressed
    /// Next on it. Plays similar songs you have, else starts over, and downloads
    /// a new song to play after that (Settings › Playback). Next always plays
    /// something, whatever is turned off there. The same as the other apps.
    private func runOut(auto: Bool) {
        guard let last = current, let app, !picking else { return }
        // Episodes don't run into music by themselves.
        if last.podcast != nil {
            if auto { stopAtEnd() } else { startOver() }
            return
        }
        let at = session
        waiting = nil
        let coming = nextSong?.download(like: last, starting: { [weak self] title in
            self?.app?.showToast("Downloading “\(title)” to play next")
        }, ready: { [weak self] t in
            guard let self, let t, at == self.session, self.remote?.target == nil, self.current != nil else { return }
            self.insertNext(t)
            // Nothing else to play meanwhile, and you haven't started it again: go on.
            if self.waiting == at, !self.playing, self.current?.id == last.id { self.advance(auto: false) }
            self.waiting = nil
        }) ?? false
        guard app.settings.autoplay else { return withoutSimilar(auto: auto, coming: coming) }
        let had = Set(queue.map(\.id))
        let key = app.trackKey(last)
        let listed = Set(app.viewData.playlists.filter { $0.tracks.contains(key) }.flatMap(\.tracks))
        let own = goOnWith(last, library: app.visibleTracks, inPlaylist: { listed.contains(app.trackKey($0)) }).filter { !had.contains($0.id) }
        // Your own songs start right away, without asking a server.
        if !own.isEmpty { return goOn(with: Array(own.prefix(20))) }
        picking = true
        // A slow server doesn't hold the music up.
        let finish: @MainActor ([Track]) -> Void = { [weak self] mix in
            guard let self, self.picking, at == self.session else { return }
            self.picking = false
            guard self.current?.id == last.id, self.remote?.target == nil else { return }
            var seen = had
            let fresh = mix.filter { $0.external != nil && seen.insert($0.id).inserted }
            // A download arrived meanwhile: that's next.
            if self.order.last != self.index { return self.advance(auto: false) }
            if fresh.isEmpty { self.withoutSimilar(auto: auto, coming: coming) } else { self.goOn(with: fresh) }
        }
        Task { finish(await discovery?.songMix(last) ?? []) }
        Task {
            try? await Task.sleep(nanoseconds: 6_000_000_000)
            finish([])
        }
    }

    private func withoutSimilar(auto: Bool, coming: Bool) {
        if !auto || app?.settings.nextLoop != false { return leave { self.startOver() } }
        if coming { waiting = session }
        stopAtEnd()
    }

    /// Adds songs at the end of the queue and plays the first of them.
    private func goOn(with songs: [Track]) {
        dropNext()
        let at = queue.count
        queue += songs
        order += songs.indices.map { at + $0 }
        leave {
            self.index = at
            self.load()
        }
        app?.showToast("Playing similar songs. Change this in Settings › Playback")
    }

    // MARK: what played before this queue

    /// The queue is about to be replaced or reshuffled: remember what played from it.
    private func remember(withCurrent: Bool) {
        guard let pos = order.firstIndex(of: index) else { return }
        let heard = order[min(from, pos)..<(withCurrent ? pos + 1 : pos)].filter { queue.indices.contains($0) }.map { queue[$0] }
        earlier = Array((earlier + heard.filter { $0.radio == nil && $0.podcast == nil }).suffix(100))
    }

    /// The song before the current queue, if it's still there to play.
    private func takeEarlier() -> Track? {
        while let t = earlier.popLast() {
            // Deleted or hidden since: skip it. Otherwise with its details as they are now.
            let now = t.isLibrary ? app?.visibleTracks.first { $0.id == t.id } : (app?.inDecoy == false ? t : nil)
            if let now, now.id != current?.id { return now }
        }
        return nil
    }

    func next(fromRemote: Bool = false) {
        if let r = routed(fromRemote) { return r.send(["action": "next"]) }
        settle()
        if isLive { return }
        // With no next song, similar ones are picked first (see runOut).
        guard repeatMode != 0 || order.last != index else { return advance(auto: false) }
        let was = index
        // If the song ended while it faded out, the next one already plays.
        leave { if self.index == was { self.advance(auto: false) } }
    }

    func previous(fromRemote: Bool = false) {
        if let r = routed(fromRemote) { return r.send(["action": "previous"]) }
        settle()
        if isLive { return }
        // Turned on in Settings: the first press starts the song over.
        if app?.settings.backRestarts == true, position > 3 {
            seek(0)
            return
        }
        leave { self.goBack() }
    }

    private func goBack() {
        guard let pos = order.firstIndex(of: index) else { return }
        if pos <= from, !looped, let before = takeEarlier() {
            // Right before the current song, so Next comes back to where you were.
            dropNext()
            queue.insert(before, at: index)
            order = orderWith(order, at: index, pos: pos)
        } else if pos > 0 {
            index = order[pos - 1]
        } else if repeatMode != 0 || looped {
            index = order[order.count - 1]
        }
        // With nothing before it, the song starts over.
        load()
    }

    func seek(_ seconds: Double, fromRemote: Bool = false) {
        if let r = routed(fromRemote) { return r.send(["action": "seek", "position_ms": Int64(seconds * 1000)]) }
        settle()
        if isLive { return }
        cancelFade()
        player.seek(to: CMTime(seconds: max(0, seconds), preferredTimescale: 600))
        position = max(0, seconds)
        updateNowPlaying()
    }

    /// Skips back or forward by `delta` seconds (podcasts: −15 / +30).
    func skip(by delta: Double) {
        let end = duration > 0 ? duration : position + delta
        seek(min(max(0, position + delta), end))
    }

    /// 1× → 1.25× → 1.5× → 2× → 1× (podcasts only; saved with the profile).
    func cycleSpeed() {
        let s = nextSpeed(podcastSpeed)
        app?.updateSettings { $0.podcastSpeed = s }
        applyRate()
        updateNowPlaying()
    }

    func toggleShuffle() {
        settle()
        // A new order: Back still goes to what you heard.
        remember(withCurrent: false)
        shuffle.toggle()
        if queue.isEmpty { return }
        if shuffle { reshuffle() } else { order = Array(queue.indices) }
        from = order.firstIndex(of: index) ?? 0
        looped = false
        dropNext()
    }

    func cycleRepeat() {
        settle()
        repeatMode = (repeatMode + 1) % 3
        dropNext()
    }

    func playNext(_ t: Track) {
        settle()
        if queue.isEmpty { return play([t]) }
        insertNext(t)
        app?.showToast("\(t.displayTitle) plays next")
    }

    /// Puts a song right after the one playing.
    private func insertNext(_ t: Track) {
        queue.append(t)
        let newIndex = queue.count - 1
        if let pos = order.firstIndex(of: index) { order.insert(newIndex, at: pos + 1) } else { order.append(newIndex) }
        dropNext()
    }

    func addToQueue(_ t: Track) {
        settle()
        if queue.isEmpty { return play([t]) }
        queue.append(t)
        order.append(queue.count - 1)
        dropNext()
        app?.showToast("Added \(t.displayTitle) to the queue")
    }

    func jump(to i: Int) {
        // Instead of the song pressed just before: `i` is a place in the queue as it is now.
        leaving?.cancel()
        leavingTo = nil
        leave {
            guard self.queue.indices.contains(i) else { return }
            self.index = i
            self.load()
        }
    }

    /// Takes deleted songs out of the queue; when one is playing, the next song that stays takes over.
    func drop(_ ids: Set<Int64>) {
        settle()
        let stays = queue.indices.filter { !(queue[$0].isLibrary && ids.contains(queue[$0].id)) }
        guard stays.count < queue.count else { return }
        let place = Dictionary(uniqueKeysWithValues: stays.enumerated().map { ($0.element, $0.offset) })
        let pos = order.firstIndex(of: index) ?? 0
        // The current song, or the next one that stays.
        guard let at = order.dropFirst(pos).first(where: { place[$0] != nil }), let now = place[at] else {
            return restrict { _ in false }
        }
        let currentGone = at != index
        let wasPlaying = playing
        dropNext()
        queue = stays.map { queue[$0] }
        from = order.prefix(from).filter { place[$0] != nil }.count
        order = order.compactMap { place[$0] }
        index = now
        if currentGone { load(wasPlaying) }
    }

    /// In decoy mode, songs outside the decoy leave the queue (and stop if playing).
    func restrict(to visible: (Track) -> Bool) {
        settle()
        guard !queue.allSatisfy(visible) else { return }
        if let t = current, !visible(t) {
            cancelFade()
            player.removeAllItems()
            curItem = nil
            loadedTrack = nil
            nextItem = nil
            nextIndex = nil
            queue = []
            order = []
            index = -1
            playing = false
            updateNowPlaying()
            return
        }
        dropNext()
        let cur = current
        queue = queue.filter(visible)
        order = Array(queue.indices)
        earlier = earlier.filter(visible)
        from = 0
        index = cur.flatMap { c in queue.firstIndex { $0.id == c.id } } ?? 0
    }

    // MARK: podcast progress

    /// Where to start an episode: where you left off, unless you finished it.
    func resumeAt(_ t: Track) -> Double {
        guard let p = t.podcast, let e = app?.viewData.episodes?[episodeKey(p.feed, p.guid)], !e.done else { return 0 }
        let len = Double(t.duration_ms) / 1000
        return e.pos_s > 5 && (len == 0 || e.pos_s < len - 10) ? e.pos_s : 0
    }

    /// Saves how far you got. Pauses, endings and switches save and sync right
    /// away; while playing it saves every 30 s and syncs with the next regular sync.
    private func saveProgress(_ t: Track, done: Bool, now: Bool) {
        guard let p = t.podcast, let app, let a = app.active, !a.preview, !app.inDecoy else { return }
        let k = episodeKey(p.feed, p.guid)
        let itemLen = curItem?.duration.seconds ?? 0
        let len = itemLen.isFinite && itemLen > 0 ? itemLen : Double(t.duration_ms) / 1000
        let raw = player.currentTime().seconds
        let pos = raw.isFinite ? raw : 0
        if pos < 1 && !done { return }
        // Within the last half minute counts as played.
        let finished = done || (len > 0 && pos >= len - 30 && len > 60)
        let entry = EpisodeProgress(pos_s: (finished ? len : pos).rounded(), done: finished, at: app.now())
        if let prev = app.viewData.episodes?[k], prev.done == entry.done, abs(prev.pos_s - entry.pos_s) < 2 { return }
        lastProgressKey = k
        lastProgressAt = Date()
        if now {
            app.update { d in
                var c = d
                var e = d.episodes ?? [:]
                e[k] = entry
                c.episodes = e
                return c
            }
        } else {
            var d = app.data
            var e = d.episodes ?? [:]
            e[k] = entry
            d.episodes = e
            app.replace(d)
        }
    }

    private func saveProgressSoon() {
        guard let t = loadedTrack, let p = t.podcast, player.rate > 0 else { return }
        let k = episodeKey(p.feed, p.guid)
        if lastProgressKey != k {
            lastProgressKey = k
            lastProgressAt = Date()
        } else if Date().timeIntervalSince(lastProgressAt) >= 30 {
            saveProgress(t, done: false, now: false)
        }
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
        c.skipForwardCommand.preferredIntervals = [30]
        c.skipBackwardCommand.preferredIntervals = [15]
        c.skipForwardCommand.addTarget { [weak self] _ in MainActor.assumeIsolated { self?.skip(by: 30) }; return .success }
        c.skipBackwardCommand.addTarget { [weak self] _ in MainActor.assumeIsolated { self?.skip(by: -15) }; return .success }
        updateCommands()
    }

    /// Podcasts get −15/+30 on the lock screen; live radio can't seek.
    private func updateCommands() {
        let c = MPRemoteCommandCenter.shared()
        c.skipForwardCommand.isEnabled = isPodcast
        c.skipBackwardCommand.isEnabled = isPodcast
        c.changePlaybackPositionCommand.isEnabled = !isLive
    }

    private func updateNowPlaying() {
        guard let t = current else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }
        let rate = t.podcast != nil ? podcastSpeed : 1
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: t.displayTitle,
            MPMediaItemPropertyArtist: t.displayArtist,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: position,
            MPNowPlayingInfoPropertyPlaybackRate: playing ? rate : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: rate,
            MPNowPlayingInfoPropertyIsLiveStream: t.radio != nil,
        ]
        if t.radio == nil { info[MPMediaItemPropertyPlaybackDuration] = Double(t.duration_ms) / 1000 }
        if let album = t.album { info[MPMediaItemPropertyAlbumTitle] = album }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        if let u = app?.api?.coverURL(for: t) {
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
