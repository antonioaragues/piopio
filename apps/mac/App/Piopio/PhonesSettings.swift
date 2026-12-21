import CoreImage.CIFilterBuiltins
import PiopioKit
import SwiftUI

/// Settings › Cloud › Phones (docs/spec/57 PP2, PP16): the iPhones that reach this Mac through your cloud, adding one
/// with a QR code, and removing one, which works at once.
struct PhonesCard: View {
    let engine: EngineController
    @State private var phones: [PhoneInfo]?
    @State private var adding = false
    @State private var removing: PhoneInfo?
    @State private var note: String?
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            CardTitle("Phones")
            ListCard {
                ForEach(phones ?? []) { phone in
                    row(phone)
                    RowDivider(inset: 14)
                }
                HStack(spacing: 8) {
                    Image(systemName: "qrcode").font(.system(size: 13)).foregroundStyle(Color.dsFg2).frame(width: 18)
                    Text(phones?.isEmpty == false ? "Use Piopio on another iPhone" : "Use Piopio on your iPhone").font(.system(size: 13))
                    Spacer()
                    Button("Add a Phone…") { note = nil; adding = true }.buttonStyle(PillStyle(compact: true))
                }
                .padding(.horizontal, 14).frame(minHeight: 46)
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true).padding(.top, 8) }
            else if let note { FinePrint(note).padding(.top, 8) }
            FinePrint("A phone reads your conversations, writes in them and answers what needs you. It can't change settings or read your keys. What it shows passes through your cloud, which can read it.").padding(.top, 8)
        }
        .task(id: engine.status) { await load() }
        // PIOPIO_DEMO_ADD_PHONE=1 (captures): the sheet with the code, open.
        .onAppear { if DebugAutomation.enabled, ProcessInfo.processInfo.environment["PIOPIO_DEMO_ADD_PHONE"] == "1" { adding = true } }
        .onChange(of: engine.phones) { _, now in phones = now }
        .sheet(isPresented: $adding) { AddPhoneSheet(engine: engine) { name in adding = false; note = name.map { "\($0) is paired." } } }
        .confirmationDialog("Remove \(removing?.name ?? "")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) {
            Button("Remove the Phone", role: .destructive) { if let removing { remove(removing) } }
            Button("Cancel", role: .cancel) { removing = nil }
        } message: { Text("It stops reaching this Mac at once. To use it again, add it with a new code.") }
    }

    private func row(_ phone: PhoneInfo) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "iphone").font(.system(size: 15)).foregroundStyle(Color.dsFg2).frame(width: 18)
            VStack(alignment: .leading, spacing: 1) {
                Text(phone.name).font(.system(size: 13)).lineLimit(1)
                Text(seen(phone)).font(.system(size: 11.5)).foregroundStyle(Color.dsFg2)
            }
            Spacer()
            Button("Remove…") { removing = phone }.buttonStyle(PillStyle(compact: true)).accessibilityLabel("Remove \(phone.name)")
        }
        .padding(.horizontal, 14).padding(.vertical, 9)
    }

    private func seen(_ phone: PhoneInfo) -> String {
        if phone.connected { return "Connected now" }
        func day(_ text: String) -> String? { ((try? Date(text, strategy: .iso8601.time(includingFractionalSeconds: true))) ?? (try? Date(text, strategy: .iso8601)))?.formatted(date: .abbreviated, time: .shortened) }
        if let last = phone.lastSeen.flatMap(day) { return "Last used \(last)" }
        return day(phone.addedAt).map { "Added \($0)" } ?? "Not used yet"
    }

    private func load() async {
        do { phones = try await engine.listPhones(); error = nil } catch { if engine.client != nil { self.error = words(error) } }
    }

    private func remove(_ phone: PhoneInfo) {
        removing = nil
        Task {
            do {
                let heard = try await engine.removePhone(phone.id)
                note = heard ? "\(phone.name) was removed." : "\(phone.name) can't use this Mac any more. Your cloud didn't answer; it's told as soon as it does."
                await load()
            } catch { self.error = words(error) }
        }
    }

    private func words(_ error: any Error) -> String { (error as? EngineError)?.message ?? error.localizedDescription }
}

/// The QR code the phone scans: good once, for five minutes, and only while this sheet is open.
struct AddPhoneSheet: View {
    let engine: EngineController
    /// Closes it; with the phone's name when one paired.
    let done: (String?) -> Void
    @State private var code: PhonesPairResult?
    @State private var expired = false
    @State private var error: String?
    @State private var round = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Add a phone").font(.system(size: 16, weight: .semibold))
                Text("Open Piopio on your iPhone, choose Connect to Your Mac, and point it at this code.").font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
            ZStack {
                if let code, !expired, let image = Self.qr(code.code) {
                    Image(nsImage: image).interpolation(.none).resizable().accessibilityLabel("Pairing code")
                } else if let error {
                    Text(error).font(.system(size: 12.5)).foregroundStyle(Color.dsWarn).multilineTextAlignment(.center).padding()
                } else if expired {
                    Text("This code expired.").font(.system(size: 13)).foregroundStyle(Color.black.opacity(0.6))
                } else { ProgressView().controlSize(.small) }
            }
            // White in dark mode too: cameras read dark on light.
            .frame(width: 240, height: 240).padding(12).background(.white, in: .rect(cornerRadius: 12))
            .frame(maxWidth: .infinity)
            FinePrint("Works once, for five minutes. Anyone who scans it can use this Mac's conversations, so don't share it.")
            HStack {
                Spacer()
                if expired || error != nil { Button("New Code") { round += 1 }.buttonStyle(PillStyle(kind: .primary)) }
                Button("Cancel") { done(nil) }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
            }
        }
        .padding(20).frame(width: 460)
        .task(id: round) { await show() }
        .onChange(of: engine.phoneAdded) { _, id in if let id, let phone = engine.phones.first(where: { $0.id == id }) { done(phone.name) } }
        .onDisappear { Task { await engine.cancelPhonePairing() } }
    }

    private func show() async {
        code = nil; expired = false; error = nil
        do {
            let made = try await engine.pairPhone()
            code = made
            let end = (try? Date(made.expiresAt, strategy: .iso8601.time(includingFractionalSeconds: true))) ?? Date().addingTimeInterval(300)
            try await Task.sleep(for: .seconds(max(0, end.timeIntervalSinceNow)))
            expired = true
        } catch is CancellationError {} catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
    }

    private static func qr(_ text: String) -> NSImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let out = filter.outputImage, let image = CIContext().createCGImage(out, from: out.extent) else { return nil }
        return NSImage(cgImage: image, size: out.extent.size)
    }
}
