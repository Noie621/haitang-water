import UIKit
import SwiftUI
import Combine
import CoreLocation
import MapboxNavigationCore
import MapboxNavigationUIKit

/// 規劃路線並開啟 Mapbox 導航畫面。
/// Mapbox 的 NavigationViewController 本身就有：
///   - 車道指引（該走哪一線，下匝道前會亮起要走的車道）
///   - 交流道、路口的放大圖（Junction view）
///   - 道路限速牌、語音轉彎提示
/// 這裡在畫面上再加我們自己的測速／超速面板。
@MainActor
final class NavigationLauncher: NSObject, NavigationViewControllerDelegate {
    static let shared = NavigationLauncher()

    private let provider = MapboxNavigationProvider(coreConfig: .init())
    private var engine: CameraAlertEngine?
    private var subscriptions = Set<AnyCancellable>()

    enum LaunchError: LocalizedError {
        case noLocation, noPresenter
        var errorDescription: String? {
            switch self {
            case .noLocation: return "還沒取得目前位置，請確認已允許定位"
            case .noPresenter: return "無法開啟導航畫面"
            }
        }
    }

    func start(to destination: CLLocationCoordinate2D, cameras: SpeedCameraStore) async throws {
        guard let origin = LocationService.shared.location?.coordinate else { throw LaunchError.noLocation }
        let mapboxNavigation = provider.mapboxNavigation

        let options = NavigationRouteOptions(coordinates: [origin, destination])
        options.locale = Locale(identifier: "zh-Hant")   // 中文轉彎指示
        options.distanceMeasurementSystem = .metric

        let request = mapboxNavigation.routingProvider().calculateRoutes(options: options)
        let routes: NavigationRoutes
        switch await request.result {
        case .success(let r): routes = r
        case .failure(let error): throw error
        }

        let navOptions = NavigationOptions(
            mapboxNavigation: mapboxNavigation,
            voiceController: provider.routeVoiceController,
            eventsManager: provider.eventsManager()
        )
        let navVC = NavigationViewController(navigationRoutes: routes, navigationOptions: navOptions)
        navVC.modalPresentationStyle = .fullScreen
        navVC.delegate = self

        attachHUD(to: navVC, cameras: cameras)

        guard let presenter = Self.topViewController() else { throw LaunchError.noPresenter }
        LocationService.shared.setBackgroundUpdates(true)
        UIApplication.shared.isIdleTimerDisabled = true
        presenter.present(navVC, animated: true)
    }

    private func attachHUD(to navVC: NavigationViewController, cameras: SpeedCameraStore) {
        let engine = CameraAlertEngine(store: cameras)
        self.engine = engine

        // Mapbox 校正到道路上的位置 + 該路段的限速
        provider.mapboxNavigation.navigation().locationMatching
            .receive(on: DispatchQueue.main)
            .sink { [weak engine] state in
                let limit = state.speedLimit.value?.converted(to: .kilometersPerHour).value
                engine?.update(location: state.location, roadLimitKmh: limit)
            }
            .store(in: &subscriptions)

        let hud = UIHostingController(rootView: DriveHUDView(engine: engine, compact: true))
        hud.view.backgroundColor = .clear
        navVC.addChild(hud)
        navVC.view.addSubview(hud.view)
        hud.view.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            hud.view.leadingAnchor.constraint(equalTo: navVC.view.safeAreaLayoutGuide.leadingAnchor, constant: 12),
            hud.view.centerYAnchor.constraint(equalTo: navVC.view.centerYAnchor, constant: 20),
        ])
        hud.didMove(toParent: navVC)
    }

    // MARK: NavigationViewControllerDelegate

    func navigationViewControllerDidDismiss(_ navigationViewController: NavigationViewController,
                                            byCanceling canceled: Bool) {
        subscriptions.removeAll()
        engine?.reset()
        engine = nil
        LocationService.shared.setBackgroundUpdates(false)
        UIApplication.shared.isIdleTimerDisabled = false
        navigationViewController.dismiss(animated: true)
    }

    // MARK: -

    static func topViewController() -> UIViewController? {
        let window = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .first { $0.isKeyWindow }
        var top = window?.rootViewController
        while let presented = top?.presentedViewController { top = presented }
        return top
    }
}
