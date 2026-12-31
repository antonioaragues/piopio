// The real test's app (test/simulator-real.test.ts). Its layout is the test's map: the top half is one big button,
// the bottom half starts with a text field. Each tap and each name sent prints a line the test reads in the app's log.
import Observation
import SwiftUI

@Observable final class Flock {
    var count = 0
}

@main struct BirdsApp: App {
    @State private var flock = Flock()
    @State private var name = ""

    var body: some Scene {
        WindowGroup {
            VStack(spacing: 0) {
                Button {
                    flock.count += 1
                    print("birds: \(flock.count)")
                } label: {
                    Text("Add a bird")
                        .font(.largeTitle.bold())
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(Color.blue)
                }
                .buttonStyle(.plain)
                VStack(spacing: 16) {
                    TextField("Name", text: $name)
                        .font(.title)
                        .multilineTextAlignment(.center)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                        .frame(height: 120)
                        .background(Color.yellow.opacity(0.3))
                        .onSubmit { print("name: \(name)") }
                    Text("\(flock.count) birds").font(.title2)
                    Spacer()
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .ignoresSafeArea()
            .onAppear { print("Birds started") }
        }
    }
}
