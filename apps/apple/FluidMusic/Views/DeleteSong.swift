import SwiftUI

/// A song, or a file hidden from the library, that someone wants to delete for good.
enum DeleteAsk: Identifiable {
    case song(Track)
    case hidden(HiddenFile)

    var id: String {
        switch self {
        case .song(let t): "song \(t.id)"
        case .hidden(let f): "file \(f.path)"
        }
    }

    var title: String {
        switch self {
        case .song(let t): t.displayTitle
        case .hidden(let f): f.title ?? f.name
        }
    }
}

/// "Delete this song?" Asked before every delete, since the file can't be brought back.
struct DeleteSongSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.dismiss) private var dismiss
    let ask: DeleteAsk
    var onDeleted: () -> Void = {}
    /// Follows the setting until it's flipped here.
    @State private var picked: Bool?
    @State private var busy = false
    @State private var err = ""

    var body: some View {
        let block = picked ?? app.settings.blockDeleted
        NavigationStack {
            Form {
                Section {
                    Text(app.conn?.local == true
                        ? "The song's file is deleted from your music folder. This can't be undone."
                        : "The song's file is deleted from your music folder, for everyone who uses this library. This can't be undone.")
                }
                Section {
                    Toggle("Keep it from coming back", isOn: Binding(get: { block }, set: { picked = $0 }))
                } footer: {
                    Text("Downloads, added files and synced folders skip this song. You can allow it again in Your Library › Hidden.")
                }
                Section {
                    Button(busy ? "Deleting…" : "Delete song", role: .destructive) { delete(block) }
                } footer: {
                    if !err.isEmpty { Text(err).foregroundStyle(.red) }
                }
            }
            .disabled(busy)
            .navigationTitle("Delete “\(ask.title)”?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
            }
        }
        .interactiveDismissDisabled(busy)
        .presentationDetents([.medium, .large])
    }

    private func delete(_ block: Bool) {
        busy = true
        err = ""
        Task {
            do {
                try await app.deleteForGood(ask, block: block)
                if case .song(let t) = ask { player.drop(t.id) }
                dismiss()
                onDeleted()
            } catch {
                err = (error as? ApiError)?.status == 405 ? "Your server is too old to delete songs. Update it first." : error.localizedDescription
            }
            busy = false
        }
    }
}
