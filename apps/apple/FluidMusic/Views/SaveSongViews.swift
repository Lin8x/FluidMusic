import SwiftUI

// Save, for a song that isn't in your library yet: where the heart is on your
// own songs, in Now playing, in Song info and at the top of the song's menu.

private extension View {
    /// Looks the song up when it shows, and again when the library changes.
    func looksUp(_ t: Track, _ app: AppModel) -> some View {
        task(id: "\(t.external?.id ?? "")|\(app.visibleTracks.count)|\(app.canManage)") {
            if t.external != nil { await app.saves.look(app, t) }
        }
    }
}

/// A round Save button, for the mini player and lists.
struct SaveIcon: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let track: Track

    var body: some View {
        if track.external != nil {
            ZStack {
                if let s = app.saves.state(app, track), s != .off {
                    Button { app.saves.save(app, track) } label: {
                        if s.busy {
                            ProgressView()
                        } else {
                            Image(systemName: s.done ? "checkmark.circle.fill" : "arrow.down.circle").foregroundStyle(s.done ? pal.accentInk : pal.muted)
                        }
                    }
                    .buttonStyle(.plain)
                    .disabled(s.busy || s.done)
                    .accessibilityLabel(s == .new ? "Save \(track.displayTitle) to your library" : "\(track.displayTitle): \(s.label)")
                }
            }
            .looksUp(track, app)
        }
    }
}

/// A labelled Save button, for Now playing and Song info.
struct SaveButton: View {
    @Environment(AppModel.self) private var app
    let track: Track

    var body: some View {
        ZStack {
            if let s = app.saves.state(app, track) {
                Button { app.saves.save(app, track) } label: {
                    Label(s.label, systemImage: s.done ? "checkmark" : "arrow.down.circle").font(.subheadline.weight(.semibold))
                }
                .disabled(s.busy || s.done)
            }
        }
        .looksUp(track, app)
    }
}

/// Save song (and Save video, from YouTube) at the top of a song's menu.
struct SaveMenuItems: View {
    @Environment(AppModel.self) private var app
    let track: Track

    var body: some View {
        if let s = app.saves.state(app, track) {
            Button { app.saves.save(app, track) } label: { Label(s.label, systemImage: s.done ? "checkmark" : "arrow.down.circle") }
                .disabled(s.busy || s.done)
            if case .site(service: ServiceIds.youtube, url: _) = saveWay(track), s != .off {
                Button { app.saves.save(app, track, video: true) } label: { Label("Save video", systemImage: "film") }
            }
            Divider()
        }
    }
}
