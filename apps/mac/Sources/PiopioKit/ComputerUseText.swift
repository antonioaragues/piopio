/// Words computer use's tool results and the transcript share (docs/spec/23). The app writes them; the transcript reads
/// them to draw the step, so they live here, once.
public enum ComputerUseText {
    /// The start of a result for refs from before Piopio restarted: nothing was done, the window was read again and its
    /// fresh refs are in the result. The transcript shows it as "Looked again at …", not as a failure.
    public static let freshLook = "Piopio restarted since you read this app, so your refs are old. Nothing was done."

    public static func isFreshLook(tool: String, output: String?) -> Bool {
        tool.hasPrefix("computer_") && (output?.hasPrefix(freshLook) ?? false)
    }
}
