/** @type {import('@bacons/apple-targets/app.plugin').Config} */
module.exports = {
  type: "watch",
  name: "JimWatch",
  displayName: "jim",
  bundleIdentifier: ".watchkitapp",
  deploymentTarget: "10.0",
  appleTeamId: "UQ6CB8CM9T",
  icon: "../../assets/images/icon.png",
  frameworks: ["SwiftUI", "WatchConnectivity", "UserNotifications"],
};
