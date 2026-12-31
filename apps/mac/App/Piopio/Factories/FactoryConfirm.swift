import PiopioKit
import SwiftUI

/// Decline asks first (docs/guide/factories.md): it ends the job, and an issue it came from isn't taken again until you
/// take it back from Left out. Every place that offers Decline goes through this.
struct DeclineConfirmation: ViewModifier {
    @Binding var job: FactoryJob?
    let decline: (FactoryJob) -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(job.map { "Decline “\($0.item.title)”?" } ?? "", isPresented: Binding(get: { job != nil }, set: { if !$0 { job = nil } }), titleVisibility: .visible, presenting: job) { j in
            Button("Decline", role: .destructive) { decline(j) }
            Button("Cancel", role: .cancel) {}
        } message: { j in
            Text(Self.consequence(j))
        }
    }

    /// What declining does to this job.
    static func consequence(_ job: FactoryJob) -> String {
        if job.item.issue != nil { return "The job ends, and the factory won't take this issue again. You can take it back from Left out." }
        if job.item.automation != nil { return "The job ends. It stays in History." }
        return "The job ends."
    }
}

extension View {
    /// Asks before declining the job set in `job`, then declines it.
    func confirmsDecline(_ job: Binding<FactoryJob?>, decline: @escaping (FactoryJob) -> Void) -> some View {
        modifier(DeclineConfirmation(job: job, decline: decline))
    }
}
