import SwiftUI

// After an import file is read: one button brings everything. Whoever wants
// less can choose playlists and songs, a period, an order and a maximum. The
// same as the desktop app's ChooseMusic.tsx.

/// A file that was read, to open its page.
struct ReadyFile: Identifiable, Hashable {
    let id = UUID()
    let result: ImportResult

    static func == (a: ReadyFile, b: ReadyFile) -> Bool { a.id == b.id }
    func hash(into h: inout Hasher) { h.combine(id) }
}

private func importCount(_ n: Int) -> String { n == 1 ? "1 song" : "\(n) songs" }

struct ChooseMusicView: View {
    @Environment(\.pal) private var pal
    let r: ImportResult
    let bring: (ImportResult) -> Void
    private let lists: [ChoiceList]
    private let years: ClosedRange<Int>?
    @State private var c: ImportChoice
    @State private var choosing = false
    @State private var open: ChoiceList?

    init(r: ImportResult, bring: @escaping (ImportResult) -> Void) {
        self.r = r
        self.bring = bring
        lists = choiceLists(r, likesName: "Liked songs from another app")
        years = yearsAdded(r)
        _c = State(initialValue: chooseEverything(r))
    }

    var body: some View {
        let total = "\(lists.count) \(lists.count == 1 ? "playlist" : "playlists"), \(importCount(countSongs(r)))"
        if choosing {
            let picked = chooseSongs(r, c)
            let n = countSongs(picked)
            List {
                let each = chosenLists(lists, c)
                Section { settings } header: { Text(total).textCase(nil) } footer: { Text(about(each)) }
                Section { rows(each) } header: { listsHeader }
            }
            .navigationTitle("Choose what to bring")
            .sheet(item: $open) { l in NavigationStack { ChooseSongs(l: l, c: $c) } }
            .safeAreaInset(edge: .bottom) {
                BigButton(title: n == 0 ? "Nothing chosen" : "Bring \(importCount(n))", enabled: n > 0) { bring(picked) }
                    .padding().frame(maxWidth: .infinity).background(.bar)
            }
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Text("\(total). \(about(lists.map(\.items)))").foregroundStyle(pal.muted)
                    BigButton(title: "Bring everything") { bring(r) }
                    QuietLink(title: "Choose what to bring") { choosing = true }
                }
                .frame(maxWidth: 560, alignment: .leading)
                .padding()
            }
            .navigationTitle("Your music is ready")
        }
    }

    private func about(_ each: [[ImportItem]]) -> String { "About \(sizeLine(each.reduce(Int64(0)) { $0 + sizeOf($1) })) if you download them." }

    @ViewBuilder private var settings: some View {
        if let years {
            Picker("Songs you added", selection: $c.period) {
                ForEach(ImportPeriod.allCases, id: \.self) { Text($0.rawValue).tag($0) }
            }
            if c.period == .between {
                Picker("From", selection: $c.from) { ForEach(years.reversed(), id: \.self) { Text(verbatim: "\($0)").tag($0) } }
                Picker("To", selection: $c.to) { ForEach(years.reversed(), id: \.self) { Text(verbatim: "\($0)").tag($0) } }
            }
            Picker("Order", selection: $c.order) {
                ForEach(ImportOrder.allCases, id: \.self) { Text($0.rawValue).tag($0) }
            }
        }
        Picker("From each playlist", selection: $c.most) {
            ForEach(mostSongs, id: \.self) { n in Text(n == 0 ? "All songs" : "The first \(n) songs").tag(n) }
        }
        Picker("Size limit", selection: $c.size) {
            ForEach(sizeLimits, id: \.self) { n in Text(n == 0 ? "No limit" : sizeLine(Int64(n) * 1_000_000)).tag(n) }
        }
    }

    private func rows(_ each: [[ImportItem]]) -> some View {
        ForEach(lists.indices, id: \.self) { i in
            let l = lists[i]
            let on = !c.off.contains(l.id)
            let some = each[i].count
            HStack {
                TickRow(name: l.name, detail: some == l.items.count ? importCount(some) : "\(some) of \(importCount(l.items.count))", on: on) { c.set([l.id], on: !on) }
                if on {
                    Button("Choose songs") { open = l }.buttonStyle(.bordered).font(.subheadline).fixedSize()
                }
            }
        }
    }

    private var listsHeader: some View {
        let all = lists.allSatisfy { !c.off.contains($0.id) }
        return HStack {
            Text("Playlists")
            Spacer()
            if lists.count > 1 {
                Button(all ? "Untick all" : "Tick all") { c.set(lists.map(\.id), on: !all) }.font(.subheadline)
            }
        }
        .textCase(nil)
    }
}

/// A line with a box to tick, by tapping anywhere on it.
private struct TickRow: View {
    @Environment(\.pal) private var pal
    let name: String
    let detail: String
    let on: Bool
    let flip: () -> Void

    var body: some View {
        Button(action: flip) {
            HStack(spacing: 12) {
                Image(systemName: on ? "checkmark.circle.fill" : "circle").font(.title3).foregroundStyle(on ? pal.accentInk : pal.muted)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).lineLimit(1).foregroundStyle(pal.ink)
                    if !detail.isEmpty { Text(detail).font(.footnote).foregroundStyle(pal.muted).lineLimit(1) }
                }
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// One playlist's songs, with a box on each.
private struct ChooseSongs: View {
    let l: ChoiceList
    @Binding var c: ImportChoice
    @Environment(\.dismiss) private var dismiss
    @State private var words = ""

    var body: some View {
        let shown = searchItems(l.items, words)
        let all = shown.allSatisfy { !c.off.contains("\(l.id):\($0)") }
        List {
            Section {
                if shown.isEmpty { Text("No songs match.").foregroundStyle(.secondary) }
                ForEach(shown, id: \.self) { i in
                    let key = "\(l.id):\(i)"
                    let on = !c.off.contains(key)
                    let s = l.items[i]
                    TickRow(name: s.title.isEmpty ? "A video without a name yet" : s.title, detail: detail(s), on: on) { c.set([key], on: !on) }
                }
            } header: { Text("Untick the songs you don’t want.").textCase(nil) }
        }
        .searchable(text: $words, placement: .navigationBarDrawer(displayMode: .always), prompt: "Find a song or artist")
        .navigationTitle(l.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button(all ? "Untick all" : "Tick all") { c.set(shown.map { "\(l.id):\($0)" }, on: !all) }.disabled(shown.isEmpty)
            }
            ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
        }
    }

    private static let day: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    private func detail(_ s: ImportItem) -> String {
        let added = s.added.flatMap { Self.day.date(from: $0) }?.formatted(date: .abbreviated, time: .omitted)
        return [s.artist, added].compactMap { $0 }.joined(separator: " · ")
    }
}

/// Every song that wasn't found: search it, sort it, and find or remove each one.
struct MissingSongsView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let list: Playlist
    let pick: (OnlineSong) -> Void
    @State private var words = ""
    @State private var sort = MissingSort.playlist

    var body: some View {
        let songs = list.online?.songs ?? []
        let shown = missingSongs(songs, words, sort: sort)
        VStack(alignment: .leading, spacing: 12) {
            Text("No close enough match on YouTube. Press Find to choose one yourself.").font(.footnote).foregroundStyle(pal.muted)
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").foregroundStyle(pal.muted)
                TextField("Find a song or artist", text: $words).textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            .padding(.horizontal, 14).frame(height: 40)
            .background(pal.ctl, in: Capsule())
            Picker("Sort songs", selection: $sort) {
                ForEach(MissingSort.allCases, id: \.self) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            HStack(spacing: 10) {
                if app.settings.usable(ServiceIds.youtube) {
                    FMButton(title: "Try all again", primary: true) {
                        app.changeSongs(list.id) { $0.lookedForAgain }
                        app.pauseFinding(list.id, false)
                    }
                }
                if !shown.isEmpty {
                    FMButton(title: searchWords(words).isEmpty ? "Remove all" : "Remove these \(shown.count)", danger: true) {
                        let undo = app.dropSongs(list.id, shown)
                        words = ""
                        app.showToast("Removed \(importCount(shown.count))", undo: undo)
                    }
                }
            }
            if !searchWords(words).isEmpty {
                Text("\(shown.count) of \(importCount(songs.filter(\.missing).count))").font(.footnote).foregroundStyle(pal.muted)
            }
            LazyVStack(alignment: .leading, spacing: 12) {
                ForEach(shown.indices, id: \.self) { i in row(i, shown[i]) }
            }
        }
    }

    private func row(_ i: Int, _ s: OnlineSong) -> some View {
        let title = s.title ?? ""
        let name = title.isEmpty ? "A video that’s gone" : title
        return HStack(spacing: 10) {
            Text("\(i + 1)").font(.footnote).monospacedDigit().foregroundStyle(pal.muted).frame(minWidth: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text(name).lineLimit(1)
                if let a = s.artist { Text(a).font(.footnote).foregroundStyle(pal.muted).lineLimit(1) }
            }
            Spacer()
            Button("Find") { pick(s) }.buttonStyle(.bordered).accessibilityLabel("Find \(name)")
            Button {
                let undo = app.dropSong(list.id, s)
                app.showToast("Removed \(name)", undo: undo)
            } label: { Image(systemName: "xmark").foregroundStyle(pal.muted).frame(width: 32, height: 32) }
                .buttonStyle(.plain).accessibilityLabel("Remove \(name)")
        }
    }
}
