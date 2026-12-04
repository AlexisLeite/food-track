module.exports = {
  dependencies: {
    // Nitro is used by the iOS HealthKit library. Android uses Health Connect directly.
    'react-native-nitro-modules': { platforms: { android: null } },
  },
};
