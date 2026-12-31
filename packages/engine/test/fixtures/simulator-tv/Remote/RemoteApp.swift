// The real test's Apple TV app (test/simulator-real.test.ts). Three buttons in a row, the first focused: each focus,
// each press, Play/Pause and leaving for the home screen print a line the test reads in the app's log.
import SwiftUI

@main struct RemoteApp: App {
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            Row()
                .onAppear { print("Remote started") }
                .onChange(of: phase) { _, now in print("phase: \(now == .background ? "background" : now == .active ? "active" : "inactive")") }
        }
    }
}

struct Row: View {
    @FocusState private var focused: String?
    private let names = ["One", "Two", "Three"]

    var body: some View {
        HStack(spacing: 60) {
            ForEach(names, id: \.self) { name in
                Button(name) { print("pressed: \(name)") }
                    .font(.title)
                    .focused($focused, equals: name)
            }
        }
        .onChange(of: focused) { _, now in if let now { print("focus: \(now)") } }
        .onPlayPauseCommand { print("play/pause") }
        .defaultFocus($focused, "One")
    }
}
