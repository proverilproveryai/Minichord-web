import CoreAudioKit
import CoreMIDI
import Darwin
import UIKit
import WebKit

private let hostMillisecondsPerTick: Double = {
    var timebase = mach_timebase_info_data_t()
    mach_timebase_info(&timebase)
    return Double(timebase.numer) / Double(timebase.denom) / 1_000_000
}()

final class InstrumentViewController: UIViewController, WKNavigationDelegate {
    private struct EndpointChoice {
        let endpoint: MIDIEndpointRef
        let uniqueID: Int32?
    }

    private final class MessageHandler: NSObject, WKScriptMessageHandler {
        weak var owner: InstrumentViewController?

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            owner?.receive(message)
        }
    }

    private var webView: WKWebView!
    private var pageURL: URL?
    private var client = MIDIClientRef()
    private var outputPort = MIDIPortRef()
    private var inputPort = MIDIPortRef()
    private var localSource = MIDIEndpointRef()
    private var destination = MIDIEndpointRef()
    private var clockSource = MIDIEndpointRef()
    private var preferredOutput: EndpointChoice?
    private var preferredClock: EndpointChoice?
    private var failedOutput = MIDIEndpointRef()
    private var destinationID: Int32?
    private var activeNotes = Set<Int>()
    private var pendingReleases: [Int32: Set<Int>] = [:]
    private var notesOn = 0
    private var notesOff = 0
    private var statusQueued = false
    private var session = 1

    override func loadView() {
        let configuration = WKWebViewConfiguration()
        let handler = MessageHandler()
        handler.owner = self
        configuration.userContentController.add(handler, name: "minichord")
        configuration.websiteDataStore = .nonPersistent()
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        view = webView
    }

    override func viewDidLoad() {
        super.viewDidLoad()

        let status = MIDIClientCreateWithBlock("Minichord Web" as CFString, &client) { [weak self] _ in
            DispatchQueue.main.async { self?.refreshEndpoints() }
        }
        if status == noErr {
            MIDIOutputPortCreate(client, "Minichord Output" as CFString, &outputPort)
            MIDISourceCreate(client, "Minichord Web Local" as CFString, &localSource)
            let scale = hostMillisecondsPerTick
            MIDIInputPortCreateWithBlock(client, "Minichord Clock" as CFString, &inputPort) { [weak self] list, connection in
                guard let connection else { return }
                let epoch = Int(bitPattern: connection)
                let packets = Self.readPackets(list, scale: scale)
                guard !packets.isEmpty else { return }
                DispatchQueue.main.async { self?.forwardClock(packets, epoch: epoch) }
            }
        }

        NotificationCenter.default.addObserver(
            self, selector: #selector(suspendInstrument), name: UIApplication.willResignActiveNotification, object: nil
        )
        guard let url = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "Web") else {
            webView.loadHTMLString("<p>Run npm run build:ios before building the Xcode project.</p>", baseURL: nil)
            return
        }
        pageURL = url
        webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
    }

    deinit {
        if inputPort != 0 { MIDIPortDispose(inputPort) }
        if outputPort != 0 { MIDIPortDispose(outputPort) }
        if localSource != 0 { MIDIEndpointDispose(localSource) }
        if client != 0 { MIDIClientDispose(client) }
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        let url = navigationAction.request.url
        decisionHandler(url == pageURL || url?.absoluteString == "about:blank" ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        publishStatus()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        setRoutes(output: destination, clock: clockSource)
        webView.reload()
    }

    private func receive(_ message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url == pageURL,
              let data = message.body as? [String: Any] else { return }

        if data["kind"] as? String == "connect" {
            showRouting()
            return
        }
        if data["kind"] as? String == "advertise" {
            showBluetooth()
            return
        }

        guard data["kind"] as? String == "send", data["session"] as? Int == session,
              destination != 0, UIApplication.shared.applicationState == .active,
              let bytes = data["bytes"] as? [Int], bytes.count == 3,
              (0x80...0x9F).contains(bytes[0]),
              (0...127).contains(bytes[1]), (0...127).contains(bytes[2]) else { return }

        let key = (bytes[0] & 0x0F) * 128 + bytes[1]
        if send(bytes.map { UInt8($0) }) != noErr {
            failedOutput = destination
            setRoutes(output: 0, clock: 0)
        } else if bytes[0] >= 0x90 && bytes[2] > 0 {
            activeNotes.insert(key)
            notesOn += 1
            queueStatus()
        } else {
            activeNotes.remove(key)
            notesOff += 1
            queueStatus()
        }
    }

    private func send(_ bytes: [UInt8]) -> OSStatus {
        var packetList = MIDIPacketList()
        return withUnsafeMutablePointer(to: &packetList) { list in
            let packet = MIDIPacketListInit(list)
            bytes.withUnsafeBufferPointer { buffer in
                _ = MIDIPacketListAdd(list, MemoryLayout<MIDIPacketList>.size, packet, mach_absolute_time(), buffer.count, buffer.baseAddress!)
            }
            return destination == localSource
                ? MIDIReceived(localSource, list)
                : MIDISend(outputPort, destination, list)
        }
    }

    private func undeliveredReleases(_ keys: Set<Int>) -> Set<Int> {
        Set(keys.filter { key in send([0x80 + UInt8(key / 128), UInt8(key % 128), 0]) != noErr })
    }

    private func releaseNotes() {
        let undelivered = undeliveredReleases(activeNotes)
        if let destinationID, !undelivered.isEmpty {
            pendingReleases[destinationID, default: []].formUnion(undelivered)
        }
        activeNotes.removeAll()
    }

    @objc private func suspendInstrument() {
        setRoutes(output: destination, clock: clockSource)
        webView.evaluateJavaScript("window.minichordSuspend?.()")
    }

    private nonisolated static func readPackets(
        _ list: UnsafePointer<MIDIPacketList>, scale: Double
    ) -> [[String: Any]] {
        guard let firstOffset = MemoryLayout<MIDIPacketList>.offset(of: \.packet),
              let dataOffset = MemoryLayout<MIDIPacket>.offset(of: \.data) else { return [] }
        var packet = UnsafeRawPointer(list).advanced(by: firstOffset).assumingMemoryBound(to: MIDIPacket.self)
        let now = mach_absolute_time()
        var packets: [[String: Any]] = []
        for index in 0..<list.pointee.numPackets {
            let start = UnsafeRawPointer(packet).advanced(by: dataOffset).assumingMemoryBound(to: UInt8.self)
            let bytes = UnsafeBufferPointer(start: start, count: Int(packet.pointee.length))
            let timestamp = packet.pointee.timeStamp
            let stamp = timestamp == 0 ? now : timestamp
            packets.append(["at": Double(stamp) * scale, "bytes": bytes.map(Int.init)])
            if index + 1 < list.pointee.numPackets {
                packet = UnsafePointer(MIDIPacketNext(packet))
            }
        }
        return packets
    }

    private func forwardClock(_ packets: [[String: Any]], epoch: Int) {
        guard epoch == session, clockSource != 0, UIApplication.shared.applicationState == .active else { return }
        callPage("minichordClock", with: [epoch, packets])
    }

    private func online(_ endpoint: MIDIEndpointRef) -> Bool {
        guard endpoint != 0 else { return false }
        var offline: Int32 = 0
        return MIDIObjectGetIntegerProperty(endpoint, kMIDIPropertyOffline, &offline) != noErr || offline == 0
    }

    private func destinations() -> [MIDIEndpointRef] {
        (0..<MIDIGetNumberOfDestinations()).map { MIDIGetDestination($0) }.filter(online)
    }

    private func sources() -> [MIDIEndpointRef] {
        (0..<MIDIGetNumberOfSources()).map { MIDIGetSource($0) }.filter { $0 != localSource && online($0) }
    }

    private func endpointName(_ endpoint: MIDIEndpointRef) -> String {
        var value: Unmanaged<CFString>?
        if MIDIObjectGetStringProperty(endpoint, kMIDIPropertyDisplayName, &value) == noErr, let value {
            return value.takeRetainedValue() as String
        }
        return "MIDI \(endpoint)"
    }

    private func matchingSource(for endpoint: MIDIEndpointRef) -> MIDIEndpointRef {
        var entity = MIDIEntityRef()
        guard endpoint != 0, MIDIEndpointGetEntity(endpoint, &entity) == noErr, entity != 0 else { return 0 }
        let matching = sources().filter { source in
            var sourceEntity = MIDIEntityRef()
            return MIDIEndpointGetEntity(source, &sourceEntity) == noErr && sourceEntity == entity
        }
        return matching.count == 1 ? matching[0] : 0
    }

    private func uniqueID(for endpoint: MIDIEndpointRef) -> Int32? {
        var id: Int32 = 0
        guard endpoint != 0,
              MIDIObjectGetIntegerProperty(endpoint, kMIDIPropertyUniqueID, &id) == noErr,
              id != 0 else { return nil }
        return id
    }

    private func choice(for endpoint: MIDIEndpointRef) -> EndpointChoice {
        EndpointChoice(endpoint: endpoint, uniqueID: uniqueID(for: endpoint))
    }

    private func resolve(_ choice: EndpointChoice?, in endpoints: [MIDIEndpointRef]) -> MIDIEndpointRef {
        guard let choice else { return 0 }
        guard let id = choice.uniqueID else {
            return endpoints.contains(choice.endpoint) ? choice.endpoint : 0
        }
        let matches = endpoints.filter { uniqueID(for: $0) == id }
        return matches.count == 1 ? matches[0] : 0
    }

    private func refreshEndpoints() {
        var outputs = destinations()
        if localSource != 0 { outputs.append(localSource) }
        if !outputs.contains(failedOutput) { failedOutput = 0 }
        let output = resolve(preferredOutput, in: outputs.filter { $0 != failedOutput })
        let input: MIDIEndpointRef
        if let preferredClock {
            input = resolve(preferredClock, in: sources())
        } else {
            input = matchingSource(for: output)
        }
        if output != destination || input != clockSource {
            setRoutes(output: output, clock: input)
        }
    }

    private func setRoutes(output: MIDIEndpointRef, clock input: MIDIEndpointRef) {
        releaseNotes()
        if clockSource != 0 { MIDIPortDisconnectSource(inputPort, clockSource) }
        destination = output
        destinationID = uniqueID(for: output)
        clockSource = 0
        session += 1
        notesOn = 0
        notesOff = 0
        if let id = destinationID, let pending = pendingReleases[id] {
            let remaining = undeliveredReleases(pending)
            if remaining.isEmpty {
                pendingReleases.removeValue(forKey: id)
            } else {
                pendingReleases[id] = remaining
                failedOutput = output
                destination = 0
                destinationID = nil
                publishStatus()
                return
            }
        }
        if inputPort != 0, input != 0, MIDIPortConnectSource(inputPort, input, UnsafeMutableRawPointer(bitPattern: session)) == noErr {
            clockSource = input
        }
        publishStatus()
    }

    private func queueStatus() {
        guard !statusQueued else { return }
        statusQueued = true
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(100)) { [weak self] in
            guard let self else { return }
            self.statusQueued = false
            self.publishStatus()
        }
    }

    private func publishStatus() {
        let phase: String
        if client == 0 || (inputPort == 0 && outputPort == 0) { phase = "unavailable" }
        else if (preferredOutput != nil && destination == 0) || (preferredClock != nil && clockSource == 0) {
            phase = "interrupted"
        } else if destination != 0 && destination == localSource { phase = "local" }
        else if destination != 0 && clockSource != 0 { phase = "ready" }
        else if destination != 0 || clockSource != 0 { phase = "partial" }
        else { phase = "waiting" }

        let status: [String: Any] = [
            "session": session,
            "phase": phase,
            "output": destination == 0 ? NSNull() : endpointName(destination) as Any,
            "clock": clockSource == 0 ? NSNull() : endpointName(clockSource) as Any,
            "notesOn": notesOn,
            "notesOff": notesOff,
        ]
        callPage("minichordMidiStatus", with: [status])
    }

    private func callPage(_ method: String, with arguments: [Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: arguments),
              let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.\(method)?.(...\(json))")
    }

    private func showRouting() {
        guard presentedViewController == nil else { return }
        let message = clockSource == 0 ? nil : "Clock: \(endpointName(clockSource))"
        let sheet = UIAlertController(title: "MIDI", message: message, preferredStyle: .actionSheet)
        if outputPort != 0 {
            for endpoint in destinations() {
                sheet.addAction(UIAlertAction(title: "Выход: \(endpointName(endpoint))", style: .default) { [weak self] _ in
                    guard let self, self.destinations().contains(endpoint) else { return }
                    self.failedOutput = 0
                    self.preferredOutput = self.choice(for: endpoint)
                    self.refreshEndpoints()
                })
            }
        }
        if localSource != 0 {
            sheet.addAction(UIAlertAction(title: "Локальный выход для Ableton Note", style: .default) { [weak self] _ in
                guard let self else { return }
                self.failedOutput = 0
                self.preferredOutput = self.choice(for: self.localSource)
                self.preferredClock = nil
                self.refreshEndpoints()
            })
        }
        if inputPort != 0 {
            sheet.addAction(UIAlertAction(title: "Clock: подбирать по MIDI-выходу", style: .default) { [weak self] _ in
                self?.preferredClock = nil
                self?.refreshEndpoints()
            })
            for source in sources() {
                sheet.addAction(UIAlertAction(title: "Clock: \(endpointName(source))", style: .default) { [weak self] _ in
                    guard let self, self.sources().contains(source) else { return }
                    self.preferredClock = self.choice(for: source)
                    self.refreshEndpoints()
                })
            }
        }
        if preferredOutput != nil || preferredClock != nil {
            sheet.addAction(UIAlertAction(title: "Сбросить маршруты", style: .destructive) { [weak self] _ in
                self?.preferredOutput = nil
                self?.preferredClock = nil
                self?.failedOutput = 0
                self?.refreshEndpoints()
                self?.publishStatus()
            })
        }
        sheet.addAction(UIAlertAction(title: "Закрыть", style: .cancel))
        sheet.popoverPresentationController?.sourceView = webView
        sheet.popoverPresentationController?.sourceRect = CGRect(x: webView.bounds.midX, y: webView.bounds.maxY - 1, width: 1, height: 1)
        present(sheet, animated: true)
    }

    private func showBluetooth() {
        guard presentedViewController == nil else { return }
        let bluetooth = CABTMIDILocalPeripheralViewController()
        bluetooth.navigationItem.rightBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .done, target: self, action: #selector(closeBluetooth)
        )
        let navigation = UINavigationController(rootViewController: bluetooth)
        navigation.modalPresentationStyle = .formSheet
        present(navigation, animated: true)
    }

    @objc private func closeBluetooth() {
        dismiss(animated: true) { [weak self] in self?.refreshEndpoints() }
    }
}
