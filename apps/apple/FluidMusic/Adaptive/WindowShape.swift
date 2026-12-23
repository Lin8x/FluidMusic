import SwiftUI

/// The app picks its layout from the space its window actually has, width and
/// height, and never from the kind of device: an iPhone, an iPad in Split View
/// or Slide Over, Stage Manager windows and external displays all get the
/// layout their window fits. The sizes are shared by every platform
/// (design/layout.json).
struct WindowShape: Equatable {
    enum Width: Comparable { case compact, medium, expanded, large, xlarge }
    enum Height: Comparable { case tiny, short, regular }
    enum Nav {
        /// Phone layout: bottom tabs, one pane, larger touch targets.
        case tabs
        /// A slim rail of icons with labels: medium windows and short ones.
        case rail
        /// The full sidebar with playlists.
        case sidebar
    }

    var width: Width
    var height: Height

    var nav: Nav {
        if width == .compact { return .tabs }
        if width == .medium || height != .regular { return .rail }
        return .sidebar
    }

    static func of(width w: CGFloat, height h: CGFloat) -> WindowShape {
        // Narrow and tall: under the medium width, or phone-shaped (about 9:16) up to the expanded width.
        let tall = w < Breakpoints.expanded && h / max(1, w) >= Breakpoints.tallRatio
        let width: Width =
            w < Breakpoints.medium || tall ? .compact
            : w < Breakpoints.expanded ? .medium
            : w < Breakpoints.large ? .expanded
            : w < Breakpoints.xlarge ? .large : .xlarge
        let height: Height = h < Breakpoints.short ? .tiny : h < Breakpoints.regular ? .short : .regular
        return WindowShape(width: width, height: height)
    }

    static func of(_ size: CGSize) -> WindowShape { of(width: size.width, height: size.height) }
}

private struct WindowShapeKey: EnvironmentKey {
    static let defaultValue = WindowShape(width: .compact, height: .regular)
}

extension EnvironmentValues {
    /// The current window's shape, for screens that arrange themselves differently.
    var windowShape: WindowShape {
        get { self[WindowShapeKey.self] }
        set { self[WindowShapeKey.self] = newValue }
    }
}
