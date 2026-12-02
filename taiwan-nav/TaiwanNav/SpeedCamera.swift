import Foundation
import CoreLocation

/// 一個測速照相／科技執法地點
struct SpeedCamera: Codable, Identifiable, Hashable {
    var id: String { "\(latitude),\(longitude),\(direction ?? "")" }
    let latitude: Double
    let longitude: Double
    /// 限速（km/h），資料沒有就是 nil
    let limitKmh: Int?
    /// 原始方向文字，例如「南向北」「雙向」
    let direction: String?
    let address: String?
    let city: String?

    var coordinate: CLLocationCoordinate2D { .init(latitude: latitude, longitude: longitude) }

    /// 這個測速點拍的是「往哪個方向開的車」（0=往北、90=往東…），雙向或不明就是 nil
    var enforcedHeading: Double? {
        guard let d = direction, !d.contains("雙向") else { return nil }
        // 「南向北」「往北」「北上」→ 取最後出現的方位字
        let map: [(String, Double)] = [("北上", 0), ("南下", 180), ("東行", 90), ("西行", 270)]
        for (k, v) in map where d.contains(k) { return v }
        let marker = d.range(of: "向", options: .backwards) ?? d.range(of: "往", options: .backwards)
        let tail = marker.map { String(d[$0.upperBound...]) } ?? d
        if tail.hasPrefix("北") { return 0 }
        if tail.hasPrefix("東") { return 90 }
        if tail.hasPrefix("南") { return 180 }
        if tail.hasPrefix("西") { return 270 }
        return nil
    }
}

/// 下載、快取警政署「測速執法設置點」開放資料
@MainActor
final class SpeedCameraStore: ObservableObject {
    @Published private(set) var cameras: [SpeedCamera] = []
    @Published private(set) var lastUpdated: Date?
    @Published private(set) var status = "尚未載入"

    /// 政府資料開放平台 資料集編號（警政署 測速執法設置點）
    static let datasetID = "7320"
    /// 在設定裡可以改成自己的 CSV 網址（例如縣市政府的科技執法清單）
    static let customURLKey = "customCameraCSVURL"

    private let cacheURL: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("speed_cameras.json")
    }()

    init() { loadCache() }

    var needsRefresh: Bool {
        guard let d = lastUpdated else { return true }
        return Date().timeIntervalSince(d) > 7 * 86_400
    }

    func refresh() async {
        status = "下載中…"
        do {
            var urls: [URL] = []
            if let s = UserDefaults.standard.string(forKey: Self.customURLKey),
               let u = URL(string: s.trimmingCharacters(in: .whitespaces)), !s.isEmpty {
                urls = [u]
            } else {
                urls = try await Self.resolveDatasetCSVURLs()
            }
            var all: [SpeedCamera] = []
            for u in urls {
                let (data, _) = try await URLSession.shared.data(from: u)
                all += CameraCSVParser.parse(data)
            }
            guard !all.isEmpty else { throw StoreError.empty }
            // 去除重複
            var seen = Set<String>()
            cameras = all.filter { seen.insert($0.id).inserted }
            lastUpdated = Date()
            status = "共 \(cameras.count) 個測速點"
            saveCache()
        } catch {
            status = "更新失敗：\(error.localizedDescription)（沿用舊資料 \(cameras.count) 筆）"
        }
    }

    /// 透過 data.gov.tw API 找到資料集最新的 CSV 下載網址
    private static func resolveDatasetCSVURLs() async throws -> [URL] {
        let api = URL(string: "https://data.gov.tw/api/v2/rest/dataset/\(datasetID)")!
        let (data, _) = try await URLSession.shared.data(from: api)
        guard
            let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
            let result = json["result"] as? [String: Any],
            let dist = result["distribution"] as? [[String: Any]]
        else { throw StoreError.badMetadata }
        let csv = dist.compactMap { d -> URL? in
            let fmt = (d["resourceFormat"] as? String ?? "").uppercased()
            guard fmt.contains("CSV"), let s = d["resourceDownloadUrl"] as? String else { return nil }
            return URL(string: s)
        }
        guard !csv.isEmpty else { throw StoreError.badMetadata }
        return csv
    }

    private func loadCache() {
        guard let data = try? Data(contentsOf: cacheURL),
              let cache = try? JSONDecoder().decode(Cache.self, from: data) else { return }
        cameras = cache.cameras
        lastUpdated = cache.updated
        status = "共 \(cameras.count) 個測速點"
    }

    private func saveCache() {
        let cache = Cache(updated: lastUpdated ?? Date(), cameras: cameras)
        if let data = try? JSONEncoder().encode(cache) { try? data.write(to: cacheURL) }
    }

    private struct Cache: Codable { let updated: Date; let cameras: [SpeedCamera] }

    enum StoreError: LocalizedError {
        case badMetadata, empty
        var errorDescription: String? {
            switch self {
            case .badMetadata: return "找不到資料集的 CSV 下載網址"
            case .empty: return "CSV 裡沒有可用的座標"
            }
        }
    }
}

/// 寬鬆的 CSV 解析：欄位名稱中英文都認得
enum CameraCSVParser {
    static func parse(_ data: Data) -> [SpeedCamera] {
        guard var text = String(data: data, encoding: .utf8)
                ?? String(data: data, encoding: String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.big5.rawValue))))
        else { return [] }
        if text.hasPrefix("\u{FEFF}") { text.removeFirst() }
        let rows = splitRows(text)
        guard let header = rows.first?.map({ $0.trimmingCharacters(in: .whitespaces).lowercased() }) else { return [] }

        func col(_ names: [String]) -> Int? {
            for n in names { if let i = header.firstIndex(where: { $0 == n.lowercased() }) { return i } }
            for n in names { if let i = header.firstIndex(where: { $0.contains(n.lowercased()) }) { return i } }
            return nil
        }
        guard let lonI = col(["Longitude", "經度", "lon", "lng"]),
              let latI = col(["Latitude", "緯度", "lat"]) else { return [] }
        let limI = col(["limit", "限速", "速限"])
        let dirI = col(["direct", "方向", "拍攝方向"])
        let addrI = col(["Address", "設置地址", "地址", "位置"])
        let cityI = col(["CityName", "縣市"])

        return rows.dropFirst().compactMap { r in
            func v(_ i: Int?) -> String? {
                guard let i, i < r.count else { return nil }
                let s = r[i].trimmingCharacters(in: .whitespaces)
                return s.isEmpty ? nil : s
            }
            guard let lon = v(lonI).flatMap(Double.init), let lat = v(latI).flatMap(Double.init),
                  (21...26.5).contains(lat), (118...123).contains(lon) else { return nil }
            let limit = v(limI).flatMap { s in
                s.split(whereSeparator: { !$0.isNumber }).first.flatMap { Int($0) }
            }
            return SpeedCamera(latitude: lat, longitude: lon, limitKmh: limit,
                               direction: v(dirI), address: v(addrI), city: v(cityI))
        }
    }

    private static func splitRows(_ text: String) -> [[String]] {
        var rows: [[String]] = [], row: [String] = [], field = "", inQuotes = false
        func handle(_ c: Character) {
            switch c {
            case "\"": inQuotes = true
            case ",": row.append(field); field = ""
            case "\n", "\r\n", "\r":
                row.append(field); field = ""
                if row.contains(where: { !$0.isEmpty }) { rows.append(row) }
                row = []
            default: field.append(c)
            }
        }
        var it = text.makeIterator()
        while let c = it.next() {
            if inQuotes {
                if c == "\"" {
                    // 連續兩個引號＝字面引號（Swift 把 "\r\n" 當成一個字元，這裡不受影響）
                    if let n = it.next() {
                        if n == "\"" { field.append("\"") } else {
                            inQuotes = false
                            handle(n)
                        }
                    } else { inQuotes = false }
                } else { field.append(c) }
            } else { handle(c) }
        }
        row.append(field)
        if row.contains(where: { !$0.isEmpty }) { rows.append(row) }
        return rows
    }
}
