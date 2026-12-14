import Foundation
import Network
import Observation

/// Whether there's internet, noticed on its own (not a setting). With the server
/// on the same Wi-Fi the library still plays; with nothing at all, downloaded
/// songs do. Same states and words as the Android app (Net.kt).
@MainActor
@Observable
final class Net {
    static let shared = Net()
    private(set) var internet = true
    @ObservationIgnored private let monitor = NWPathMonitor()

    private init() {
        monitor.pathUpdateHandler = { path in
            let ok = path.status == .satisfied
            Task { @MainActor in Net.shared.internet = ok }
        }
        monitor.start(queue: DispatchQueue(label: "fluidmusic.net"))
    }
}

enum NetState { case ok, noInternetServer, noConnection, serverDown }

func netStateOf(internet: Bool, serverOffline: Bool) -> NetState {
    if serverOffline { return internet ? .serverDown : .noConnection }
    return internet ? .ok : .noInternetServer
}

func netText(_ s: NetState) -> String {
    switch s {
    case .noInternetServer: "No internet right now. Your server is on this Wi-Fi, so your library still plays. Radio and free music come back on their own."
    case .noConnection: "No internet connection. Songs downloaded to this device still play. Everything comes back on its own when you reconnect."
    case .serverDown: "Can't reach your server. Songs downloaded to this device still play. Your library comes back when the server answers."
    case .ok: ""
    }
}
