// Test tooling only: this file and test/ are excluded from the published
// package (.npmignore). The Babel settings live here, not in a babel.config.js,
// so nothing in the package can influence an Integrator's own build.
module.exports = {
  testEnvironment: "node",
  testMatch: ["<rootDir>/test/**/*.test.js"],
  testPathIgnorePatterns: ["/node_modules/", "<rootDir>/examples/"],
  modulePathIgnorePatterns: ["<rootDir>/examples/"],
  transform: {
    "\\.js$": [
      "babel-jest",
      {
        babelrc: false,
        configFile: false,
        presets: [["@babel/preset-env", { targets: { node: "current" } }]],
      },
    ],
  },
};
