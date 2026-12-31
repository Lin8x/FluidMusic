import FluidVault
import SwiftUI

// 24 words on paper that bring synced data back when every device is lost.
// The words and the order are the same as in the computer and Android apps.

/// Settings › Sync. `has`: there's a set of words already.
struct RecoveryWordsSection: View {
    let has: Bool
    let onChange: () -> Void
    @State private var words: [String]?

    var body: some View {
        Section {
            Button(has ? "Make new words" : "Make recovery words") {
                Task { if await ConfirmYou.ask() { words = (try? recoveryWords())?.components(separatedBy: " ") } }
            }
        } header: { Text("Recovery words") } footer: {
            Text(has ? "You have a set of 24 words on paper. Lost it? Make new ones, and the old ones stop working."
                 : "24 words on paper that bring your likes, playlists and settings back if you lose every device.")
        }
        .sheet(isPresented: Binding(get: { words != nil }, set: { if !$0 { words = nil } })) {
            if let words { NavigationStack { WriteWords(words: words, onChange: onChange) } }
        }
    }
}

private struct WriteWords: View {
    @Environment(SyncEngine.self) private var sync
    @Environment(\.dismiss) private var dismiss
    let words: [String]
    let onChange: () -> Void
    private enum Step { case show, check, done }
    @State private var step = Step.show
    @State private var ask: [Int] = []
    @State private var typed = ["", "", ""]
    @State private var busy = false
    @State private var err = ""

    private var title: String {
        switch step {
        case .show: "Write these 24 words down"
        case .check: "Check your paper"
        case .done: "Your recovery words work"
        }
    }

    var body: some View {
        Form {
            Section { content } header: { Text(title).font(.headline).textCase(nil) }
            if !err.isEmpty { Section { Text(err).foregroundStyle(.red) } }
        }
        .navigationTitle("Recovery words")
        .navigationBarTitleDisplayMode(.inline)
        .interactiveDismissDisabled(step != .done)
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() }.disabled(busy) } }
    }

    @ViewBuilder private var content: some View {
        switch step {
        case .show:
            Text("On paper, in this order. Don’t take a photo of them: with these words and access to your server, someone could read your data.")
            HStack(alignment: .top) {
                ForEach([0, 12], id: \.self) { from in
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(from..<(from + 12), id: \.self) { i in Text("\(i + 1). \(words[i])").fontWeight(.semibold) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            Button("I’ve written them down") {
                ask = Array(words.indices.shuffled().prefix(3)).sorted()
                step = .check
            }
        case .check:
            Text("Type these three words from it.")
            ForEach(Array(ask.enumerated()), id: \.offset) { i, n in
                TextField("Word \(n + 1)", text: $typed[i]).textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            Button(busy ? "Testing…" : "Check") { check() }.disabled(busy || typed.contains { $0.isEmpty })
            Button("Back") {
                err = ""
                step = .show
            }.disabled(busy)
        case .done:
            Text("Keep the paper somewhere safe, away from your devices. If you lose every device and the words, nobody can bring your data back.")
            Button("Done") { dismiss() }
        }
    }

    private func check() {
        for (i, n) in ask.enumerated() where typed[i].trimmingCharacters(in: .whitespaces).lowercased() != words[n] {
            err = "Word \(n + 1) isn’t right. Look at your paper, or go back to see the words again."
            return
        }
        err = ""
        busy = true
        Task {
            do {
                try await sync.addRecovery(words.joined(separator: " "))
                step = .done
                onChange()
            } catch {
                err = "That didn’t work. Check that your server is on and up to date, and try again."
            }
            busy = false
        }
    }
}

/// On a new device, once it's connected to the server.
struct UseWords: View {
    @Environment(SyncEngine.self) private var sync
    @Environment(\.pal) private var pal
    let onBack: () -> Void
    @State private var text = ""
    @State private var busy = false
    @State private var err = ""

    private var count: Int { text.split(whereSeparator: \.isWhitespace).count }

    var body: some View {
        Backdrop {
            Text("Recovery words").font(.title.bold())
            Text("Type your 24 recovery words, with a space between them.").multilineTextAlignment(.center).foregroundStyle(pal.muted)
            TextField("Recovery words", text: $text, axis: .vertical).lineLimit(4...8)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .padding(16).background(pal.ctl, in: RoundedRectangle(cornerRadius: 12))
            Text("\(count) of 24 words").font(.caption).foregroundStyle(pal.muted)
            if !err.isEmpty { Text(err).foregroundStyle(.red) }
            FMButton(title: busy ? "Getting it back…" : "Get my profile back", primary: true, enabled: !busy && count == 24) { go() }
            FMButton(title: "Back", action: onBack)
        }
    }

    private func go() {
        guard (try? recoveryOpen(words: text)) != nil else {
            err = "One of these words isn’t right, or they’re not in the right order. Compare them with your paper."
            return
        }
        busy = true
        err = ""
        Task {
            do { try await sync.recover(text) } catch {
                err = (error as? ApiError)?.status == 404
                    ? "This server has nothing for these words. Check that it’s the server you synced with, and that these are your newest words."
                    : "That didn’t work. Check that your server is on and up to date, and try again."
            }
            busy = false
        }
    }
}
