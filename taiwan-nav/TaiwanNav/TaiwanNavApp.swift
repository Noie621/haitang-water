import SwiftUI

@main
struct TaiwanNavApp: App {
    @StateObject private var cameras = SpeedCameraStore()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(cameras)
                .task {
                    LocationService.shared.start()
                    // 資料超過 7 天就自動更新
                    if cameras.needsRefresh { await cameras.refresh() }
                }
        }
    }
}
