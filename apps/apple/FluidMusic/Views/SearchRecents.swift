import SwiftUI

/// Your last searches, or one row of those that fit what you're typing.
struct RecentSearches: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let typed: String
    let onPick: (String) -> Void

    var body: some View {
        let list = recentFor(app.searches, typed)
        if !list.isEmpty {
            if typed.trimmingCharacters(in: .whitespaces).isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text("Recent searches").font(.title3.bold())
                        Spacer()
                        Button("Clear all") { app.clearSearches() }.font(.footnote)
                    }
                    ForEach(list, id: \.q) { e in
                        HStack(spacing: 12) {
                            Button { onPick(e.q) } label: {
                                Label(e.q, systemImage: "clock").lineLimit(1)
                                    .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
                                    .contentShape(Rectangle())
                            }
                            Button { app.forgetSearch(e.q) } label: {
                                Image(systemName: "xmark").font(.footnote).foregroundStyle(pal.muted)
                                    .frame(width: 40, height: 40).contentShape(Rectangle())
                            }
                            .accessibilityLabel("Remove \(e.q) from search history")
                        }
                        .buttonStyle(.plain)
                    }
                    NavigationLink("See full history") { SearchHistoryView() }.font(.footnote.bold())
                }
            } else {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(list, id: \.q) { e in
                            Button { onPick(e.q) } label: { Label(e.q, systemImage: "clock").lineLimit(1) }
                                .buttonStyle(.bordered).buttonBorderShape(.capsule).font(.footnote)
                        }
                    }
                }
            }
        }
    }
}

/// Settings › Privacy › Search history: everything you searched for on this device.
struct SearchHistoryView: View {
    @Environment(AppModel.self) private var app
    @State private var confirming = false

    var body: some View {
        let list = app.searches
        List {
            Section {
                if list.isEmpty { Text("Nothing yet.").foregroundStyle(.secondary) }
                ForEach(list, id: \.q) { e in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(e.q)
                        Text(Date(timeIntervalSince1970: Double(e.at) / 1000).formatted(date: .abbreviated, time: .shortened))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
                .onDelete { at in for q in at.map({ list[$0].q }) { app.forgetSearch(q) } }
            } footer: {
                Text("What you searched for, newest first. It stays on this device, encrypted with your profile. Swipe one to remove it.")
            }
            if !list.isEmpty { Button("Clear search history", role: .destructive) { confirming = true } }
        }
        .navigationTitle("Search history")
        .confirmationDialog("Clear your search history on this device?", isPresented: $confirming, titleVisibility: .visible) {
            Button("Clear search history", role: .destructive) { app.clearSearches() }
        }
    }
}
