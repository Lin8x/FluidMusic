import SwiftUI

/// "Convert to album" on a playlist: the album's name and artist, and what changes.
struct PlaylistToAlbumSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let playlist: Playlist
    /// Its songs in the library, each once.
    let list: [Track]
    @State private var title: String
    @State private var artist: String
    @State private var busy = false
    @State private var err = ""

    init(playlist: Playlist, songs: [Track]) {
        self.playlist = playlist
        var seen = Set<Int64>()
        list = songs.filter { seen.insert($0.id).inserted }
        _title = State(initialValue: playlist.name)
        _artist = State(initialValue: albumArtist(songs))
    }

    private var ready: Bool {
        !title.trimmingCharacters(in: .whitespaces).isEmpty && !artist.trimmingCharacters(in: .whitespaces).isEmpty
    }

    private var note: String {
        let who = app.conn?.local == true ? "" : ", for everyone who uses this library"
        let from = list.count == 1 ? "album it is" : "albums they are"
        let later = playlist.online?.server == app.serverKey ? " Songs you add later from the same online playlist will go on this album too." : ""
        return "\(songCount(list.count)) will move to this album, off the \(from) on now\(who). The album takes the place of this playlist.\(later)"
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Album name") { TextField("Album name", text: $title) }
                Section {
                    TextField("Album artist", text: $artist)
                } header: {
                    Text("Album artist")
                } footer: {
                    Text(note)
                }
                Section {
                    Button(busy ? "Converting…" : "Convert to album", action: convert).disabled(!ready)
                } footer: {
                    if !err.isEmpty { Text(err).foregroundStyle(.red) }
                }
            }
            .disabled(busy)
            .navigationTitle("Convert to album")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
            }
        }
        .interactiveDismissDisabled(busy)
        .presentationDetents([.medium, .large])
    }

    private func convert() {
        busy = true
        err = ""
        Task {
            do {
                try await app.convertToAlbum(playlist, list, title: title, artist: artist)
                dismiss()
            } catch {
                err = error.localizedDescription
            }
            busy = false
        }
    }
}
