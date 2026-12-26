import SwiftUI

func songCount(_ n: Int) -> String { n == 1 ? "1 song" : "\(n) songs" }

/// A song, a file hidden from the library, or an artist and all their songs, that someone wants to delete,
/// or songs in Recently deleted that should go for good.
enum DeleteAsk: Identifiable {
    case song(Track)
    case hidden(HiddenFile)
    case artist(ArtistDetail)
    case forGood([DeletedSong], String)

    var id: String {
        switch self {
        case .song(let t): "song \(t.id)"
        case .hidden(let f): "file \(f.path)"
        case .artist(let d): "artist \(d.artist.id)"
        case .forGood(let list, _): "for good \(list.map(\.id).joined(separator: " "))"
        }
    }

    var title: String {
        switch self {
        case .song(let t): t.displayTitle
        case .hidden(let f): f.title ?? f.name
        case .artist(let d): d.artist.name
        case .forGood(_, let what): what
        }
    }

    /// Whether the files are removed for good, with no way back.
    var isForGood: Bool { if case .forGood = self { true } else { false } }

    /// Whether more than one song goes.
    var many: Bool {
        switch self {
        case .artist(let d): d.tracks.count > 1
        case .forGood(let list, _): list.count > 1
        case .song, .hidden: false
        }
    }

    var question: String {
        if case .artist(let d) = self {
            "Delete \(title) and \(many ? "all \(d.tracks.count) songs" : "their 1 song")?"
        } else if isForGood {
            "Delete \(many ? title : "“\(title)”") for good?"
        } else {
            "Delete “\(title)”?"
        }
    }

    var button: String {
        if case .artist(let d) = self, many { "Delete \(d.tracks.count) songs" } else if isForGood { "Delete for good" } else { "Delete song" }
    }
}

/// "Delete this song?", or an artist and all their songs. Asked before every delete.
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
    /// Whether the server keeps deleted songs for a while; nil until it has said. Older ones don't.
    @State private var keeps: Bool?

    var body: some View {
        let block = picked ?? app.settings.blockDeleted
        let them = ask.many ? "them" : "it"
        let these = ask.many ? "these songs. Other songs by \(ask.title) can still be added" : "this song"
        NavigationStack {
            Form {
                Section {
                    let files = ask.many ? "The files of these songs are" : "The song's file is"
                    let who = app.conn?.local == true ? "" : ", for everyone who uses this library"
                    // The bar at the top cuts off a long name.
                    if case .artist = ask { Text(ask.question).font(.headline) }
                    if ask.isForGood {
                        Text("The \(ask.many ? "files are" : "file is") removed for good. This can't be undone.")
                    } else {
                        Text("\(files) deleted from your music folder\(who).\(undoNote)")
                    }
                }
                if case .artist(let d) = ask { others(d) }
                if !ask.isForGood {
                    Section {
                        Toggle("Keep \(them) from coming back", isOn: Binding(get: { block }, set: { picked = $0 }))
                    } footer: {
                        Text("Downloads, added files and synced folders skip \(these). You can allow \(them) again in Your Library › Hidden.")
                    }
                }
                Section {
                    Button(busy ? "Deleting…" : ask.button, role: .destructive) { delete(block) }
                } footer: {
                    if !err.isEmpty { Text(err).foregroundStyle(.red) }
                }
            }
            .disabled(busy)
            .navigationTitle(ask.question)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
            }
        }
        .interactiveDismissDisabled(busy)
        .task {
            do {
                if try await app.api?.deleted() != nil { keeps = true }
            } catch {
                if let e = error as? ApiError, e.status == 404 || e.status == 405 { keeps = false }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private var undoNote: String {
        switch keeps {
        case nil: ""
        case true?: " You can put \(ask.many ? "them" : "it") back for 30 days in Your Library › Hidden."
        case false?: " This can't be undone."
        }
    }

    /// What else changes: songs that go from other artists' pages, and songs that keep the artist here.
    @ViewBuilder private func others(_ d: ArtistDetail) -> some View {
        if !d.shared.isEmpty {
            Section("\(songCount(d.shared.count)) with other artists will be gone from their pages too") {
                ForEach(d.shared) { t in
                    let names = t.artistNames.filter { $0 != d.artist.name }
                    Text(names.isEmpty ? t.displayTitle : "\(t.displayTitle) with \(names.joined(separator: ", "))")
                }
            }
        }
        if d.songsByOthers > 0 {
            Section {
                Text("\(songCount(d.songsByOthers)) by others on \(ask.title)'s albums \(d.songsByOthers == 1 ? "stays" : "stay"), so \(ask.title) stays in your library too.")
            }
        }
    }

    private func delete(_ block: Bool) {
        busy = true
        err = ""
        Task {
            do {
                let r = try await app.deleteForGood(ask, block: block)
                if !r.gone.isEmpty { player.drop(Set(r.gone.map(\.id))) }
                if let problem = r.problem {
                    err = problem
                } else {
                    dismiss()
                    onDeleted()
                }
            } catch {
                err = (error as? ApiError)?.status == 405 ? "Your server is too old to delete songs. Update it first." : error.localizedDescription
            }
            busy = false
        }
    }
}
