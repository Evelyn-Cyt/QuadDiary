module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  moduleFileExtensions: ['ts', 'js'],
  clearMocks: true,
  cacheDirectory: '<rootDir>/.jest-cache',
  testMatch: ['**/*.test.ts']
}
