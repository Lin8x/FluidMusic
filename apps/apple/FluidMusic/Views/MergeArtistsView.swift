import SwiftUI

// Merge artists: the same artist under another name, or from another platform,
// whatever the two names are. The same as Android's ui/MergeArtists.kt and the
// desktop app's Merge artists button: pick the other artist, then the name to
// keep. On the page of an artist you have no songs by, pick the artist in your
// library they belong to. Typing a name that isn't in your library keeps it as
// another name.

struct MergeArtistsView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let name: String
    /// Theirs when they're in your library, nil on the page of an artist you have no songs by.
    let id: Int64?
    @State private var words = ""
    @State private var pick: Artist?
    @State private var busy = false
    @State private var err = ""

    private var list: [Artist] {
        let w = fold(words).split(whereSeparator: \.isWhitespace).map(String.init)
        return Array(app.visibleArtists.filter { a in a.id != id && w.allSatisfy { fold(a.name).contains($0) } }.prefix(40))
    }

    private var typed: String { words.trimmingCharacters(in: .whitespaces) }

    private var known: Bool {
        typed.isEmpty || fold(typed) == fold(name) || app.visibleArtists.contains { fold($0.name) == fold(typed) }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    TextField(id != nil ? "Find an artist, or type another name" : "Find an artist", text: $words)
                        .autocorrectionDisabled()
                } footer: {
                    Text(id != nil
                        ? "The same artist under another name, or from another platform? Pick them, whatever the name."
                        : "Is \(name) the same artist as one in your library, under another name or from another platform? Pick them, and songs you save under \(name) will go there.")
                }
                if let id, !known {
                    Section {
                        Button {
                            run("Songs by \(typed) will show up under \(name)", goTo: id) { try await $0.addArtistAlias(id, name: typed) }
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Add “\(typed)” as another name").bold()
                                Text("Not in your library yet. Songs you save later under “\(typed)” will go under \(name).").font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                Section {
                    if list.isEmpty {
                        Text(app.visibleArtists.count <= 1 ? "No other artists in your library yet." : "No artist by that name.").foregroundStyle(.secondary)
                    }
                    ForEach(list) { a in
                        Button {
                            if let id {
                                pick = a
                            } else {
                                run("\(name) is now part of \(a.name)", goTo: a.id) { try await $0.addArtistAlias(a.id, name: name) }
                            }
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(a.name)
                                Text("\(a.album_count) albums · \(a.track_count) songs").font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                if !err.isEmpty { Section { Text(err).foregroundStyle(.red) } }
            }
            .disabled(busy)
            .navigationTitle("Merge \(name)")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .confirmationDialog("Which name should stay?", isPresented: Binding(get: { pick != nil }, set: { if !$0 { pick = nil } }),
                                titleVisibility: .visible, presenting: pick) { other in
                if let id {
                    Button("Keep \(name)") { run("\(other.name) is now part of \(name)", goTo: id) { try await $0.mergeArtist(other.id, into: id) } }
                    Button("Keep \(other.name)") { run("\(name) is now part of \(other.name)", goTo: other.id) { try await $0.mergeArtist(id, into: other.id) } }
                }
                Button("Cancel", role: .cancel) {}
            } message: { other in
                Text("\(name) and \(other.name) become one artist with all their songs and albums. The other name is kept, so songs saved under it later still go here. Your music files aren't changed.")
            }
        }
    }

    private func run(_ toast: String, goTo: Int64, _ f: @escaping (Api) async throws -> Void) {
        guard let api = app.api, !busy else { return }
        busy = true
        err = ""
        Task {
            defer { busy = false }
            do {
                try await f(api)
                app.refreshLibrary()
                app.showToast(toast)
                dismiss()
                app.goTo = GoTo(.dest(.artist(goTo)))
            } catch {
                err = error.localizedDescription
            }
        }
    }
}
