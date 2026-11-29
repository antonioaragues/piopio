import Foundation

/// Tells when any of some files changes, from the file system's own events instead of a timer. Each file is watched
/// itself (written in place, grown, its attributes) and through its folder (saved by writing a temporary file and
/// renaming it over, as editors and `.atomic` writes do; deleted; created again). A burst of events is one call,
/// `delay` after the last. A change to another file in the same folder calls too: callers check what they care about
/// (a date, the contents). Stops with `cancel()` or when released.
public final class FileWatch: @unchecked Sendable {
    private let queue = DispatchQueue(label: "app.piopio.filewatch")
    private let onQueue = DispatchSpecificKey<Bool>()
    private let urls: [URL]
    private let delay: DispatchTimeInterval
    private let onChange: @Sendable () -> Void
    private var sources: [DispatchSourceFileSystemObject] = []
    private var pending: DispatchWorkItem?
    private var cancelled = false

    public init(_ urls: [URL], delay: DispatchTimeInterval = .milliseconds(100), onChange: @escaping @Sendable () -> Void) {
        self.urls = urls.map(\.standardizedFileURL)
        self.delay = delay
        self.onChange = onChange
        queue.setSpecific(key: onQueue, value: true)
        queue.sync { arm() }
    }

    deinit { cancel() }

    /// Each change as an element, for a `for await` loop; the watch ends with the loop (or its task).
    public static func changes(_ urls: [URL], delay: DispatchTimeInterval = .milliseconds(100)) -> AsyncStream<Void> {
        AsyncStream(bufferingPolicy: .bufferingNewest(1)) { continuation in
            let watch = FileWatch(urls, delay: delay) { continuation.yield() }
            continuation.onTermination = { _ in watch.cancel() }
        }
    }

    public func cancel() {
        // Released from its own handler, deinit runs on the queue: waiting on it there would never return.
        let stop = {
            self.cancelled = true
            self.pending?.cancel()
            self.sources.forEach { $0.cancel() }
            self.sources = []
        }
        if DispatchQueue.getSpecific(key: onQueue) == true { stop() } else { queue.sync(execute: stop) }
    }

    /// Opens a source on every file and on every folder they're in. Called again after each change, since a file
    /// replaced by a rename is a new file: the old source watches what's gone.
    private func arm() {
        sources.forEach { $0.cancel() }
        sources = []
        let folders = Set(urls.map { $0.deletingLastPathComponent().path })
        for path in urls.map(\.path) + folders.sorted() { watch(path) }
    }

    private func watch(_ path: String) {
        let fd = open(path, O_EVTONLY)
        guard fd >= 0 else { return } // not there (yet): its folder's source sees it come
        let source = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: [.write, .extend, .attrib, .delete, .rename], queue: queue)
        source.setEventHandler { [weak self] in self?.changed() }
        source.setCancelHandler { close(fd) }
        source.resume()
        sources.append(source)
    }

    private func changed() {
        guard !cancelled else { return }
        pending?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, !self.cancelled else { return }
            self.arm()
            self.onChange()
        }
        pending = work
        queue.asyncAfter(deadline: .now() + delay, execute: work)
    }
}
