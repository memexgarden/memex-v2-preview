import AppKit
import SwiftUI

@MainActor
final class InstallerModel: ObservableObject {
    @Published var log = "Preparing Memex..."
    @Published var running = false
    @Published var complete = false
    @Published var failed = false

    func start() {
        guard !running, !complete else { return }
        running = true
        failed = false

        guard let resourceURL = Bundle.main.resourceURL else {
            finish(error: "Installer resources are missing.")
            return
        }
        guard let applicationSupportURL = FileManager.default.urls(
            for: .applicationSupportDirectory,
            in: .userDomainMask
        ).first else {
            finish(error: "The application support directory is unavailable.")
            return
        }
        let bundledReleaseURL = resourceURL.appendingPathComponent("bundle")
        let installURL = applicationSupportURL.appendingPathComponent(
            "Memex Self-Hosted",
            isDirectory: true
        )

        do {
            try FileManager.default.createDirectory(
                at: installURL.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            let copy = Process()
            copy.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
            copy.arguments = [bundledReleaseURL.path, installURL.path]
            try copy.run()
            copy.waitUntilExit()
            guard copy.terminationStatus == 0 else {
                finish(error: "The release files could not be installed.")
                return
            }
        } catch {
            finish(error: error.localizedDescription)
            return
        }

        let scriptURL = installURL.appendingPathComponent("install.sh")
        let process = Process()
        let pipe = Pipe()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = [scriptURL.path]
        process.currentDirectoryURL = scriptURL.deletingLastPathComponent()
        process.standardOutput = pipe
        process.standardError = pipe
        process.environment = ProcessInfo.processInfo.environment.merging([
            "MEMEX_INSTALL_DIR": installURL.path,
            "MEMEX_INSTALL_ROOT": installURL.path
        ]) { _, new in new }

        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty, let output = String(data: data, encoding: .utf8) else {
                return
            }
            Task { @MainActor in
                self?.log += "\n" + output.trimmingCharacters(in: .newlines)
            }
        }
        process.terminationHandler = { [weak self] task in
            pipe.fileHandleForReading.readabilityHandler = nil
            Task { @MainActor in
                if task.terminationStatus == 0 {
                    self?.running = false
                    self?.complete = true
                    self?.log += "\nSetup opened in your browser."
                } else {
                    self?.finish(error: "Installation stopped. Review the last message and retry.")
                }
            }
        }

        do {
            try process.run()
        } catch {
            finish(error: error.localizedDescription)
        }
    }

    private func finish(error: String) {
        running = false
        failed = true
        log += "\n" + error
    }
}

struct InstallerView: View {
    @StateObject private var model = InstallerModel()

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("Memex Self-Hosted")
                .font(.system(size: 28, weight: .semibold))
            Text(model.complete ? "Setup is ready" : "Installing your private Memex")
                .font(.system(size: 15))
                .foregroundStyle(.secondary)

            ScrollView {
                Text(model.log)
                    .font(.system(size: 12, design: .monospaced))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
            }
            .frame(minHeight: 210)
            .padding(12)
            .background(Color(nsColor: .textBackgroundColor))
            .overlay(
                RoundedRectangle(cornerRadius: 6)
                    .stroke(Color(nsColor: .separatorColor), lineWidth: 1)
            )

            HStack {
                if model.running {
                    ProgressView().controlSize(.small)
                    Text("This may take several minutes")
                        .font(.system(size: 12))
                        .foregroundStyle(.secondary)
                }
                Spacer()
                if model.failed {
                    Button("Retry") { model.start() }
                        .buttonStyle(.borderedProminent)
                } else if model.complete {
                    Button("Close") { NSApplication.shared.terminate(nil) }
                        .buttonStyle(.borderedProminent)
                }
            }
        }
        .padding(28)
        .frame(minWidth: 620, minHeight: 390)
        .onAppear { model.start() }
    }
}

@main
struct MemexSelfHostedInstallerApp: App {
    var body: some Scene {
        WindowGroup {
            InstallerView()
        }
        .windowResizability(.contentMinSize)
    }
}
