import AVFoundation
import PiopioKit
import PiopioPhoneKit
import SwiftUI
import VisionKit

/// Connecting this iPhone to your Mac (docs/spec/57 §5.1): scan the code in its Settings, see where it leads, connect.
struct ConnectView: View {
    let paired: (PhoneIdentity) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var code: PairingCode?
    @State private var working = false
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            Group {
                if let code { confirm(code) } else { scan }
            }
            .background(Color.page).foregroundStyle(Color.fg)
            .navigationTitle("Connect to your Mac").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel", role: .cancel) { dismiss() }.disabled(working) } }
        }
        .interactiveDismissDisabled(working)
        #if DEBUG
        // `-pair <code>` at launch, for the simulator, which has no camera. Debug builds only: a link never pairs.
        .onAppear { if let text = UserDefaults.standard.string(forKey: "pair") { read(text) } }
        #endif
    }

    private var scan: some View {
        VStack(spacing: 20) {
            Text("On your Mac, open Piopio’s Settings › Cloud, choose Add a Phone, and point this iPhone at the code.")
                .foregroundStyle(Color.fg2).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            CodeScanner(found: read).clipShape(.rect(cornerRadius: 20)).frame(maxWidth: 420, maxHeight: 420)
            if let problem { Text(problem).font(.subheadline).multilineTextAlignment(.center).accessibilityAddTraits(.updatesFrequently) }
            Spacer(minLength: 0)
        }
        .padding(24).frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func confirm(_ code: PairingCode) -> some View {
        VStack(alignment: .leading, spacing: 20) {
            Image(systemName: "desktopcomputer").font(.system(size: 40)).foregroundStyle(Color.fg2).padding(.top, 24).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 8) {
                Text(code.macName).font(.title2.bold())
                Text("Through your cloud at \(code.host)").foregroundStyle(Color.fg2)
            }
            Text("This iPhone will read its conversations, write in them and answer what needs you. You can remove it on the Mac at any time.").foregroundStyle(Color.fg2)
            Text("Your cloud passes everything on, and can read it. It can’t ask your Mac for anything in this iPhone’s name.").foregroundStyle(Color.fg2)
            if let problem { Text(problem).font(.subheadline.weight(.medium)) }
            Spacer()
            if problem == nil {
                Button { connect(code) } label: { if working { ProgressView().tint(.page) } else { Text("Connect") } }.buttonStyle(InkButton(primary: true, height: 52)).disabled(working)
            } else {
                Button("Scan Again") { self.code = nil; problem = nil }.buttonStyle(InkButton(primary: true, height: 52))
            }
        }
        .padding(28).frame(maxWidth: 560, maxHeight: .infinity, alignment: .topLeading).frame(maxWidth: .infinity)
    }

    private func read(_ text: String) {
        guard code == nil else { return }
        do { code = try PairingCode(text); problem = nil } catch { problem = (error as? EngineError)?.message ?? error.localizedDescription }
    }

    private func connect(_ code: PairingCode) {
        working = true
        Task {
            defer { working = false }
            do {
                let me = try await PhoneIdentity.pair(code, name: UIDevice.current.name)
                try me.save()
                paired(me)
            } catch { problem = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }
}

/// The camera, reading QR codes; words in its place where there isn't one or it isn't allowed.
private struct CodeScanner: View {
    let found: (String) -> Void
    @State private var allowed: Bool?

    var body: some View {
        ZStack {
            Color.card
            if !DataScannerViewController.isSupported {
                Text("This device can’t scan codes.").foregroundStyle(Color.fg2).padding()
            } else if allowed == true {
                Camera(found: found)
            } else if allowed == false {
                VStack(spacing: 12) {
                    Text("Piopio needs the camera to read the code.").foregroundStyle(Color.fg2).multilineTextAlignment(.center)
                    Button("Open Settings") { if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) } }.buttonStyle(InkButton(primary: false, height: 44))
                }
                .padding(24)
            }
        }
        .aspectRatio(1, contentMode: .fit)
        .task { if DataScannerViewController.isSupported { allowed = await AVCaptureDevice.requestAccess(for: .video) } }
    }

    private struct Camera: UIViewControllerRepresentable {
        let found: (String) -> Void
        func makeUIViewController(context: Context) -> DataScannerViewController {
            let c = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], qualityLevel: .balanced, isHighlightingEnabled: true)
            c.delegate = context.coordinator
            try? c.startScanning()
            return c
        }
        func updateUIViewController(_ c: DataScannerViewController, context: Context) { if !c.isScanning { try? c.startScanning() } }
        static func dismantleUIViewController(_ c: DataScannerViewController, coordinator: Coordinator) { c.stopScanning() }
        func makeCoordinator() -> Coordinator { Coordinator(found: found) }
        final class Coordinator: NSObject, DataScannerViewControllerDelegate {
            let found: (String) -> Void
            init(found: @escaping (String) -> Void) { self.found = found }
            func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
                for case .barcode(let code) in items { if let text = code.payloadStringValue { return found(text) } }
            }
        }
    }
}

/// The app over your own cloud.
struct PairedView: View {
    let me: PhoneIdentity
    /// The pairing is gone; with why, when it wasn't you.
    let leave: (String?) -> Void
    @State private var client: CloudClient
    @State private var store: PhoneStore
    @Environment(\.scenePhase) private var phase

    init?(me: PhoneIdentity, leave: @escaping (String?) -> Void) {
        guard let client = try? CloudClient(me) else { return nil }
        self.me = me; self.leave = leave
        _client = State(initialValue: client)
        _store = State(initialValue: PhoneStore(client: client))
    }

    var body: some View {
        HomeView(menu: .paired(mac: me.macName, disconnect: { end(nil) }))
            .environment(store)
            .task { await store.start() }
            .onChange(of: phase) { _, now in if now == .active { Task { await client.wake() } } }
            .onChange(of: store.removed) { _, gone in if gone { end("This iPhone was removed on \(me.macName). To use it again, add it there with a new code.") } }
    }

    private func end(_ why: String?) {
        PhoneIdentity.forget()
        Task { await client.close() }
        leave(why)
    }
}
