import Foundation

/// Reads and writes backup files in one folder: the app's own iCloud Drive
/// folder on a device, or any local folder when testing.
struct CloudBackupStore {
    let folder: URL

    struct Entry {
        let name: String
        /// False while the file is still waiting to be sent to iCloud.
        let isUploaded: Bool
    }

    enum Failure: LocalizedError {
        case unavailable, timedOut

        var errorDescription: String? {
            switch self {
            case .unavailable:
                return "iCloud Drive isn't available. Check that you're signed in to iCloud and that iCloud Drive is on."
            case .timedOut:
                return "The backup couldn't be downloaded from iCloud. Check your connection and try again."
            }
        }
    }

    /// The folder shown as "jim" in iCloud Drive. Asking for the container can
    /// block, so don't call this on the main thread.
    static func iCloud() throws -> CloudBackupStore {
        guard let container = FileManager.default.url(forUbiquityContainerIdentifier: nil) else {
            throw Failure.unavailable
        }
        let folder = container.appendingPathComponent("Documents", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return CloudBackupStore(folder: folder)
    }

    func save(_ contents: String, as name: String) throws {
        try coordinate(writing: folder.appendingPathComponent(name), options: .forReplacing) {
            try Data(contents.utf8).write(to: $0, options: .atomic)
        }
    }

    func remove(_ name: String) throws {
        try coordinate(writing: folder.appendingPathComponent(name), options: .forDeleting) {
            try FileManager.default.removeItem(at: $0)
        }
    }

    /// The backups this device knows about, including ones not downloaded yet.
    func list() throws -> [Entry] {
        let files = try FileManager.default.contentsOfDirectory(
            at: folder, includingPropertiesForKeys: [.ubiquitousItemIsUploadedKey])
        return files.compactMap { url in
            let name = Self.realName(url.lastPathComponent)
            guard name.hasSuffix(".json") else { return nil }
            let values = try? url.resourceValues(forKeys: [.ubiquitousItemIsUploadedKey])
            // A placeholder only exists because the file is already in iCloud.
            let isPlaceholder = name != url.lastPathComponent
            return Entry(name: name, isUploaded: isPlaceholder || values?.ubiquitousItemIsUploaded ?? false)
        }
    }

    /// Downloads the file first if it's only in iCloud. Blocks for up to `timeout`.
    func read(_ name: String, timeout: TimeInterval) throws -> String {
        let url = folder.appendingPathComponent(name)
        // Throws for a file that isn't in iCloud, which can just be read.
        if (try? FileManager.default.startDownloadingUbiquitousItem(at: url)) != nil {
            let deadline = Date().addingTimeInterval(timeout)
            while !Self.isDownloaded(url) {
                guard Date() < deadline else { throw Failure.timedOut }
                Thread.sleep(forTimeInterval: 0.25)
            }
        }

        var coordinatorError: NSError?
        var result: Result<String, Error> = .failure(Failure.timedOut)
        NSFileCoordinator().coordinate(readingItemAt: url, error: &coordinatorError) { url in
            result = Result { try String(contentsOf: url, encoding: .utf8) }
        }
        if let coordinatorError { throw coordinatorError }
        return try result.get()
    }

    private static func isDownloaded(_ url: URL) -> Bool {
        // URLs cache these values, so ask a fresh one each time.
        var fresh = URL(fileURLWithPath: url.path)
        fresh.removeAllCachedResourceValues()
        let values = try? fresh.resourceValues(forKeys: [.ubiquitousItemDownloadingStatusKey])
        return values?.ubiquitousItemDownloadingStatus == .current
    }

    /// Older iOS versions show a file that isn't downloaded as ".name.json.icloud".
    static func realName(_ fileName: String) -> String {
        guard fileName.hasPrefix("."), fileName.hasSuffix(".icloud") else { return fileName }
        return String(fileName.dropFirst().dropLast(".icloud".count))
    }

    private func coordinate(
        writing url: URL, options: NSFileCoordinator.WritingOptions, _ work: (URL) throws -> Void
    ) throws {
        var coordinatorError: NSError?
        var workError: Error?
        NSFileCoordinator().coordinate(writingItemAt: url, options: options, error: &coordinatorError) {
            do { try work($0) } catch { workError = error }
        }
        if let error = coordinatorError ?? workError { throw error }
    }
}
