import Foundation
import UIKit

/// Native module that keeps backup files in the user's own iCloud Drive.
/// Called from JS via NativeModules.CloudBackupBridge (see src/cloudBackup.ts).
@objc(CloudBackupBridge)
class CloudBackupBridge: NSObject {
    // iCloud calls can block, so they all run here, one at a time.
    private let queue = DispatchQueue(label: "com.jaredkrajewski.jim.cloud-backup", qos: .userInitiated)
    private var search: CloudBackupSearch?

    @objc static func requiresMainQueueSetup() -> Bool { false }

    /// False when signed out of iCloud or when iCloud Drive is off.
    @objc(isAvailable:reject:)
    func isAvailable(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        resolve(FileManager.default.ubiquityIdentityToken != nil)
    }

    @objc(save:contents:resolve:reject:)
    func save(
        _ name: String, contents: String,
        resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock
    ) {
        // Backups often start as the app leaves the screen. This keeps iOS from
        // suspending it halfway. iOS does the upload itself afterwards.
        var task = UIBackgroundTaskIdentifier.invalid
        let finish = {
            DispatchQueue.main.async {
                guard task != .invalid else { return }
                UIApplication.shared.endBackgroundTask(task)
                task = .invalid
            }
        }
        DispatchQueue.main.async {
            task = UIApplication.shared.beginBackgroundTask(withName: "iCloud backup", expirationHandler: finish)
            self.run(resolve, reject, finally: finish) { try $0.save(contents, as: name) }
        }
    }

    @objc(remove:resolve:reject:)
    func remove(
        _ name: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock
    ) {
        run(resolve, reject) { try $0.remove(name) }
    }

    @objc(read:resolve:reject:)
    func read(
        _ name: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock
    ) {
        run(resolve, reject) { try $0.read(name, timeout: 45) }
    }

    /// Lists backups as [{ name, isUploaded }]. A new install hears about its files
    /// from iCloud a few seconds after it first asks, so with `waitSeconds` above 0
    /// this waits up to that long for the first one to turn up.
    @objc(list:resolve:reject:)
    func list(
        _ waitSeconds: Double, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock
    ) {
        let listFolder = {
            self.run(resolve, reject) { try $0.list().map { ["name": $0.name, "isUploaded": $0.isUploaded] } }
        }
        guard waitSeconds > 0 else { return listFolder() }

        queue.async {
            // Opens the container, which is what makes iCloud start looking.
            guard (try? CloudBackupStore.iCloud()) != nil else { return listFolder() }
            DispatchQueue.main.async {
                self.search?.stop()
                self.search = CloudBackupSearch(timeout: waitSeconds) { found in
                    self.search = nil
                    self.run(resolve, reject) { store in
                        var entries = try store.list().map { ["name": $0.name, "isUploaded": $0.isUploaded] as [String: Any] }
                        let known = Set(entries.compactMap { $0["name"] as? String })
                        entries += found.filter { !known.contains($0) }.map { ["name": $0, "isUploaded": true] }
                        return entries
                    }
                }
            }
        }
    }

    private func run<T>(
        _ resolve: @escaping RCTPromiseResolveBlock, _ reject: @escaping RCTPromiseRejectBlock,
        finally: @escaping () -> Void = {}, _ work: @escaping (CloudBackupStore) throws -> T
    ) {
        queue.async {
            defer { finally() }
            do {
                let result = try work(try CloudBackupStore.iCloud())
                resolve(result is Void ? NSNull() : result)
            } catch {
                reject("CLOUD_BACKUP_ERROR", error.localizedDescription, error)
            }
        }
    }
}

/// Asks iCloud which backups exist, including ones that haven't reached this
/// device. Use from the main thread. Calls `done` once, unless stopped first.
private final class CloudBackupSearch {
    private let query = NSMetadataQuery()
    private var observers: [NSObjectProtocol] = []
    private var done: (([String]) -> Void)?

    init(timeout: TimeInterval, done: @escaping ([String]) -> Void) {
        self.done = done
        query.searchScopes = [NSMetadataQueryUbiquitousDocumentsScope]
        query.predicate = NSPredicate(format: "%K LIKE '*.json'", NSMetadataItemFSNameKey)
        for name in [NSNotification.Name.NSMetadataQueryDidFinishGathering, .NSMetadataQueryDidUpdate] {
            observers.append(NotificationCenter.default.addObserver(
                forName: name, object: query, queue: .main
            ) { [weak self] _ in
                guard let self, self.query.resultCount > 0 else { return }
                self.finish()
            })
        }
        query.start()
        DispatchQueue.main.asyncAfter(deadline: .now() + timeout) { [weak self] in self?.finish() }
    }

    func stop() {
        let done = self.done
        self.done = nil
        query.stop()
        observers.forEach(NotificationCenter.default.removeObserver)
        observers = []
        done?([])
    }

    private func finish() {
        guard let done else { return }
        query.disableUpdates()
        let names = query.results.compactMap {
            ($0 as? NSMetadataItem)?.value(forAttribute: NSMetadataItemFSNameKey) as? String
        }
        self.done = nil
        stop()
        done(names)
    }
}
