import SwiftUI
import MapKit

struct ContentView: View {
    @EnvironmentObject private var cameras: SpeedCameraStore
    @StateObject private var search = DestinationSearch()
    @State private var errorText: String?
    @State private var starting = false
    @State private var showFreeDrive = false
    @State private var showSettings = false

    var body: some View {
        NavigationView {
            List {
                Section {
                    Button {
                        showFreeDrive = true
                    } label: {
                        Label("只開測速提醒（不導航）", systemImage: "camera.metering.center.weighted")
                    }
                }

                if !search.results.isEmpty {
                    Section("搜尋結果") {
                        ForEach(search.results, id: \.self) { item in
                            Button { go(to: item) } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.name ?? "未命名地點").foregroundColor(.primary)
                                    Text(item.placemark.title ?? "")
                                        .font(.caption).foregroundColor(.secondary)
                                }
                            }
                            .disabled(starting)
                        }
                    }
                }

                Section("測速照相資料") {
                    Text(cameras.status).font(.footnote)
                    if let d = cameras.lastUpdated {
                        Text("更新於 \(d.formatted(date: .abbreviated, time: .shortened))")
                            .font(.caption).foregroundColor(.secondary)
                    }
                    Button("立即更新") { Task { await cameras.refresh() } }
                }
            }
            .searchable(text: $search.query, prompt: "要去哪裡？")
            .onSubmit(of: .search) { search.run() }
            .navigationTitle("副駕導航")
            .toolbar {
                Button { showSettings = true } label: { Image(systemName: "gearshape") }
            }
            .overlay { if starting { ProgressView("規劃路線中…").padding().background(.regularMaterial).cornerRadius(12) } }
            .alert("無法導航", isPresented: .constant(errorText != nil)) {
                Button("好") { errorText = nil }
            } message: { Text(errorText ?? "") }
            .fullScreenCover(isPresented: $showFreeDrive) { FreeDriveView(store: cameras) }
            .sheet(isPresented: $showSettings) { SettingsView() }
        }
        .navigationViewStyle(.stack)
    }

    private func go(to item: MKMapItem) {
        starting = true
        Task {
            defer { starting = false }
            do {
                try await NavigationLauncher.shared.start(to: item.placemark.coordinate, name: item.name, cameras: cameras)
            } catch {
                errorText = error.localizedDescription
            }
        }
    }
}

/// 用 Apple 地圖的地點搜尋（免費、中文地址和店名都找得到）
@MainActor
final class DestinationSearch: ObservableObject {
    @Published var query = ""
    @Published private(set) var results: [MKMapItem] = []

    func run() {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { results = []; return }
        let req = MKLocalSearch.Request()
        req.naturalLanguageQuery = q
        if let loc = LocationService.shared.location {
            req.region = MKCoordinateRegion(center: loc.coordinate,
                                            latitudinalMeters: 50_000, longitudinalMeters: 50_000)
        }
        MKLocalSearch(request: req).start { [weak self] resp, _ in
            Task { @MainActor in self?.results = resp?.mapItems ?? [] }
        }
    }
}

struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @AppStorage(CameraAlertEngine.toleranceKey) private var tolerance = 5
    @AppStorage(CameraAlertEngine.voiceKey) private var voice = true
    @AppStorage(SpeedCameraStore.customURLKey) private var customURL = ""
    @AppStorage(NavigationLauncher.simulateKey) private var simulate = false

    var body: some View {
        NavigationView {
            Form {
                Section {
                    Stepper("超過限速 \(tolerance) km/h 才警告", value: $tolerance, in: 0...20)
                    Toggle("測速語音提醒", isOn: $voice)
                } header: { Text("超速提醒") }

                Section {
                    Toggle("模擬行駛", isOn: $simulate)
                } header: { Text("測試") } footer: {
                    Text("開啟後，導航時車子會自己沿著路線開，可以在家先看交流道的車道指引、聽測速提醒。改完要把 App 完全關掉再打開才生效。開車時請關閉。")
                }

                Section {
                    TextField("自訂 CSV 網址（留空＝警政署資料）", text: $customURL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: { Text("測速照相資料來源") } footer: {
                    Text("CSV 需要有經度、緯度欄位，限速、方向欄位可有可無。改完回首頁按「立即更新」。")
                }
            }
            .navigationTitle("設定")
            .toolbar { Button("完成") { dismiss() } }
        }
    }
}
