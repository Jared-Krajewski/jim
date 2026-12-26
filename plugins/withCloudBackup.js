/**
 * Config plugin for backups in the user's iCloud Drive.
 *
 * What it does:
 *  1. Adds the iCloud Documents entitlements for `iCloud.<bundle id>`
 *  2. Shows the app's iCloud folder in the Files app, under the app's name
 *  3. Copies the CloudBackup* native files into ios/ and adds them to Xcode
 *
 * TestFlight and App Store builds use the same container, so they share
 * backups. Xcode's automatic signing registers the container with Apple.
 */

const {
  withEntitlementsPlist,
  withInfoPlist,
  withXcodeProject,
} = require("@expo/config-plugins");
const path = require("path");
const fs = require("fs");

const SRC_DIR = path.join(__dirname, "ios-src");
const NATIVE_FILES = [
  "CloudBackupBridge.m",
  "CloudBackupBridge.swift",
  "CloudBackupStore.swift",
];

/** @type {import('@expo/config-plugins').ConfigPlugin} */
const withCloudBackup = (config) => {
  const container = `iCloud.${config.ios.bundleIdentifier}`;

  config = withEntitlementsPlist(config, (c) => {
    c.modResults["com.apple.developer.icloud-container-identifiers"] = [container];
    c.modResults["com.apple.developer.ubiquity-container-identifiers"] = [container];
    c.modResults["com.apple.developer.icloud-services"] = ["CloudDocuments"];
    return c;
  });

  // iOS only re-reads this when the build number changes.
  config = withInfoPlist(config, (c) => {
    c.modResults.NSUbiquitousContainers = {
      [container]: {
        NSUbiquitousContainerIsDocumentScopePublic: true,
        NSUbiquitousContainerName: config.name,
        NSUbiquitousContainerSupportedFolderLevels: "None",
      },
    };
    return c;
  });

  return withXcodeProject(config, (c) => {
    const project = c.modResults;
    const { projectName, platformProjectRoot } = c.modRequest;
    const target = project.findTargetKey(projectName);
    const group = project.findPBXGroupKey({ name: projectName });
    if (!target || !group) {
      throw new Error("[withCloudBackup] Couldn't find the app target in Xcode.");
    }
    for (const file of NATIVE_FILES) {
      fs.copyFileSync(
        path.join(SRC_DIR, file),
        path.join(platformProjectRoot, file),
      );
      // Does nothing if the file is already in the project.
      project.addSourceFile(file, { target }, group);
    }
    return c;
  });
};

module.exports = withCloudBackup;
