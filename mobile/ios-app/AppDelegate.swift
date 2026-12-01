import AVFoundation
import Capacitor
import UIKit

// Заменяет AppDelegate из шаблона Capacitor: проект iOS создаётся заново при каждой сборке (scripts/ios-prepare.sh).
@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Категория «воспроизведение»: музыка играет при выключенном экране и не глушится переключателем звука.
        // Вместе с UIBackgroundModes = audio в Info.plist это даёт игру в фоне.
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
            try AVAudioSession.sharedInstance().setActive(true)
        } catch {
            NSLog("Nocta: не удалось настроить звук: \(error.localizedDescription)")
        }
        return true
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}
