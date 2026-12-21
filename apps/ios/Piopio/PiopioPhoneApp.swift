import PiopioKit
import PiopioPhoneKit
import SwiftUI

@main
struct PiopioPhoneApp: App {
    /// Looking around with the example, until a Mac is paired.
    @AppStorage("example") private var example = false
    @State private var me = PhoneIdentity.saved()
    @State private var ended: String?

    var body: some Scene {
        WindowGroup {
            Group {
                if let me, let paired = PairedView(me: me, leave: { why in ended = why; self.me = nil }) { paired.id(me.id) }
                else if example { ExampleView(leave: { example = false }) }
                else { WelcomeView(ended: ended, look: { example = true }, paired: { ended = nil; me = $0 }) }
            }
            .tint(.fg)
        }
    }
}

/// The app over the example cloud.
struct ExampleView: View {
    let leave: () -> Void
    @State private var client: DemoClient
    @State private var store: PhoneStore

    init(leave: @escaping () -> Void) {
        self.leave = leave
        // `-macAsleep YES` at launch: the example with the Mac asleep, for captures.
        let client = DemoClient(macAwake: !UserDefaults.standard.bool(forKey: "macAsleep"))
        _client = State(initialValue: client)
        _store = State(initialValue: PhoneStore(client: client))
    }

    var body: some View {
        HomeView(menu: .example(leave: leave, setMac: { awake in Task { await client.setMac(awake: awake) } }))
            .environment(store)
            .task { await store.start() }
    }
}

/// What Home's own menu offers.
enum HomeMenu {
    case example(leave: () -> Void, setMac: (Bool) -> Void)
    case paired(mac: String, disconnect: () -> Void)
}

struct WelcomeView: View {
    /// Why the last pairing ended, when it was from the Mac.
    let ended: String?
    let look: () -> Void
    let paired: (PhoneIdentity) -> Void
    @State private var connecting = false
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                Image(uiImage: UIImage(named: scheme == .dark ? "ChickDark.png" : "Chick.png") ?? UIImage()).resizable().frame(width: 72, height: 72).clipShape(.circle).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 10) {
                    Text("Piopio on your phone").font(.largeTitle.bold())
                    Text("The same conversations as your Mac, wherever you are.").foregroundStyle(Color.fg2)
                }
                VStack(alignment: .leading, spacing: 20) {
                    point("bell", "Answer what needs you", "Read exactly what it asks, then allow or deny it.")
                    point("circle.dotted", "Follow what's running", "Watch a run, add a note to it, or stop it.")
                    point("cloud", "Through your own cloud", "Your Cloudflare account or your server passes it on. There’s no Piopio account.")
                }
            }
            .padding(.horizontal, 28).padding(.top, 56).padding(.bottom, 24)
            .frame(maxWidth: 560, alignment: .leading).frame(maxWidth: .infinity)
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 12) {
                if let ended { Text(ended).font(.subheadline).multilineTextAlignment(.center) }
                Button("Connect to Your Mac") { connecting = true }.buttonStyle(InkButton(primary: true, height: 52))
                Button("Look around with an example", action: look).buttonStyle(InkButton(primary: false, height: 52))
            }
            .padding(.horizontal, 28).padding(.vertical, 12).frame(maxWidth: 560)
            .frame(maxWidth: .infinity).background(Color.page)
        }
        .background(Color.page).foregroundStyle(Color.fg)
        .sheet(isPresented: $connecting) { ConnectView(paired: paired) }
        #if DEBUG
        .onAppear { if UserDefaults.standard.string(forKey: "pair") != nil { connecting = true } }
        #endif
    }

    private func point(_ symbol: String, _ title: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 14) {
            Image(systemName: symbol).font(.title3).frame(width: 28).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.callout.weight(.semibold))
                Text(text).font(.subheadline).foregroundStyle(Color.fg2)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
