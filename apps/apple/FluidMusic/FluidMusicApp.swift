import FluidVault
import SwiftUI

@main
struct FluidMusicApp: App {
    @State private var app: AppModel
    @State private var sync: SyncEngine
    @State private var player: Player
    @State private var discovery: DiscoveryEngine
    @State private var remote: RemoteEngine
    @State private var updates: UpdateEngine
    @State private var lyrics: LyricsEngine
    @State private var radio: RadioEngine
    @State private var podcasts: PodcastEngine
    private let backups: BackupEngine

    init() {
        useSecurityChip(chip: PhoneChip())
        let a = AppModel()
        _app = State(initialValue: a)
        _sync = State(initialValue: SyncEngine(app: a))
        let p = Player(app: a)
        let d = DiscoveryEngine(app: a)
        let r = RemoteEngine(app: a)
        p.discovery = d
        p.remote = r
        p.nextSong = NextSong(app: a)
        r.player = p
        _player = State(initialValue: p)
        _discovery = State(initialValue: d)
        _remote = State(initialValue: r)
        _lyrics = State(initialValue: LyricsEngine(app: a))
        let rad = RadioEngine(app: a)
        rad.player = p
        _radio = State(initialValue: rad)
        let pod = PodcastEngine(app: a)
        pod.player = p
        _podcasts = State(initialValue: pod)
        backups = BackupEngine(app: a)
        let u = UpdateEngine()
        // Background tasks must be registered before the app finishes launching.
        u.registerBackgroundTask()
        _updates = State(initialValue: u)
        a.openKept()
        ConfirmYou.app = a
        if a.conn?.local == true || a.conn?.linked == true { a.resumeLocal() } else if a.conn != nil { a.refreshLibrary() }
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .environment(sync)
                .environment(player)
                .environment(discovery)
                .environment(remote)
                .environment(updates)
                .environment(lyrics)
                .environment(radio)
                .environment(podcasts)
                .environment(\.backups, backups)
        }
    }
}

private struct BackupsKey: EnvironmentKey {
    static let defaultValue: BackupEngine? = nil
}

extension EnvironmentValues {
    var backups: BackupEngine? {
        get { self[BackupsKey.self] }
        set { self[BackupsKey.self] = newValue }
    }
}
