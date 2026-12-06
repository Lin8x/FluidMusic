import SwiftUI

@main
struct FluidMusicApp: App {
    @State private var app: AppModel
    @State private var sync: SyncEngine
    @State private var player: Player
    private let backups: BackupEngine

    init() {
        let a = AppModel()
        _app = State(initialValue: a)
        _sync = State(initialValue: SyncEngine(app: a))
        _player = State(initialValue: Player(app: a))
        backups = BackupEngine(app: a)
        if a.conn != nil { a.refreshLibrary() }
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .environment(sync)
                .environment(player)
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
