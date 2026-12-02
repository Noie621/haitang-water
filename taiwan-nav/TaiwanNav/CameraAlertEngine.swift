import Foundation
import CoreLocation
import AVFoundation

/// 用目前位置、方向和車速，判斷前方的測速點和是否超速，並用語音提醒
@MainActor
final class CameraAlertEngine: ObservableObject {
    struct Upcoming: Equatable {
        let camera: SpeedCamera
        let distance: Double
    }

    @Published private(set) var speedKmh: Double = 0
    @Published private(set) var roadLimitKmh: Double?
    @Published private(set) var upcoming: Upcoming?
    @Published private(set) var isOverspeed = false

    /// 目前用來判斷超速的限速：接近測速點時用測速點的限速，否則用道路限速
    var effectiveLimitKmh: Double? {
        if let u = upcoming, u.distance < 600, let l = u.camera.limitKmh { return Double(l) }
        return roadLimitKmh
    }

    static let toleranceKey = "overspeedToleranceKmh"
    static let voiceKey = "cameraVoiceEnabled"

    private let store: SpeedCameraStore
    private let speech = AVSpeechSynthesizer()
    /// 每個測速點已經講過哪些距離
    private var announced: [String: Set<Int>] = [:]
    private var lastOverspeedSpeech = Date.distantPast
    private var lastCourse: Double?

    /// 提前提醒的距離（公尺）
    private let alertDistances = [1000, 500, 200]
    /// 搜尋範圍
    private let lookAhead: Double = 1_200

    init(store: SpeedCameraStore) {
        self.store = store
        UserDefaults.standard.register(defaults: [Self.toleranceKey: 5, Self.voiceKey: true])
        try? AVAudioSession.sharedInstance().setCategory(
            .playback, mode: .voicePrompt,
            options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers])
    }

    /// 每次有新位置就呼叫。roadLimitKmh 是 Mapbox 給的道路限速（沒有就傳 nil）
    func update(location: CLLocation, roadLimitKmh: Double?) {
        if location.speed >= 0 { speedKmh = location.speed * 3.6 }
        self.roadLimitKmh = roadLimitKmh
        // 車速太慢時 GPS 方向不準，沿用上一次的方向
        if location.course >= 0, location.speed > 2 { lastCourse = location.course }

        upcoming = findUpcoming(from: location)
        announceCamera()
        checkOverspeed()
    }

    func reset() {
        announced.removeAll()
        upcoming = nil
        isOverspeed = false
        speech.stopSpeaking(at: .immediate)
    }

    private func findUpcoming(from loc: CLLocation) -> Upcoming? {
        var best: Upcoming?
        let lat = loc.coordinate.latitude, lon = loc.coordinate.longitude
        // 快速粗篩：約 0.015 度 ≈ 1.6 km
        for cam in store.cameras where abs(cam.latitude - lat) < 0.015 && abs(cam.longitude - lon) < 0.015 {
            let d = loc.distance(from: CLLocation(latitude: cam.latitude, longitude: cam.longitude))
            guard d < lookAhead else { continue }
            if let course = lastCourse {
                // 測速點要在車頭前方 ±40° 以內
                let bearing = Self.bearing(from: loc.coordinate, to: cam.coordinate)
                if d > 40, Self.angleDiff(bearing, course) > 40 { continue }
                // 測速點有標方向時，行車方向要相符（±60°）
                if let h = cam.enforcedHeading, Self.angleDiff(h, course) > 60 { continue }
            }
            if best == nil || d < best!.distance { best = Upcoming(camera: cam, distance: d) }
        }
        return best
    }

    private func announceCamera() {
        guard let u = upcoming else { return }
        var said = announced[u.camera.id, default: []]
        // 找出已經越過、但還沒講過的最近一個門檻（只講一次，避免一次連講好幾句）
        guard let threshold = alertDistances.filter({ Double($0) >= u.distance && !said.contains($0) }).min()
        else { return }
        // 把更遠的門檻也標成講過
        for t in alertDistances where t >= threshold { said.insert(t) }
        announced[u.camera.id] = said

        // 講實際距離（四捨五入到 100 公尺），不是講門檻
        let meters = max(100, Int((u.distance / 100).rounded()) * 100)
        let dist = meters >= 1000 ? "1 公里" : "\(meters) 公尺"
        let limit = u.camera.limitKmh.map { "，限速 \($0)" } ?? ""
        say("前方 \(dist) 測速照相\(limit)")
    }

    private func checkOverspeed() {
        guard let limit = effectiveLimitKmh else { isOverspeed = false; return }
        let tolerance = UserDefaults.standard.double(forKey: Self.toleranceKey)
        isOverspeed = speedKmh > limit + tolerance
        if isOverspeed, Date().timeIntervalSince(lastOverspeedSpeech) > 12 {
            lastOverspeedSpeech = Date()
            say("超速，限速 \(Int(limit))")
        }
    }

    private func say(_ text: String) {
        guard UserDefaults.standard.bool(forKey: Self.voiceKey) else { return }
        try? AVAudioSession.sharedInstance().setActive(true)
        let u = AVSpeechUtterance(string: text)
        u.voice = AVSpeechSynthesisVoice(language: "zh-TW")
        u.rate = 0.52
        speech.speak(u)
    }

    // MARK: - 幾何

    static func bearing(from a: CLLocationCoordinate2D, to b: CLLocationCoordinate2D) -> Double {
        let φ1 = a.latitude * .pi / 180, φ2 = b.latitude * .pi / 180
        let Δλ = (b.longitude - a.longitude) * .pi / 180
        let y = sin(Δλ) * cos(φ2)
        let x = cos(φ1) * sin(φ2) - sin(φ1) * cos(φ2) * cos(Δλ)
        return (atan2(y, x) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360)
    }

    static func angleDiff(_ a: Double, _ b: Double) -> Double {
        let d = abs(a - b).truncatingRemainder(dividingBy: 360)
        return d > 180 ? 360 - d : d
    }
}
