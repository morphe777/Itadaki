import { expect, test } from '@playwright/test';
import { releases } from '../../src/lib/changelog';

const TEXT = `# Changelog
Intro.

## [Unreleased]
### Added
- Not yet.

## [0.2.0] - 2026-12-18
### Fixed
- B.

## [0.1.0] - 2026-12-17
- A.
`;

test('changelog: released versions newest first, Unreleased left out, limit kept', () => {
  expect(releases(TEXT)).toEqual([
    { version: '0.2.0', date: '2026-12-18', lines: ['### Fixed', '- B.'] },
    { version: '0.1.0', date: '2026-12-17', lines: ['- A.'] },
  ]);
  expect(releases(TEXT, 1).map((r) => r.version)).toEqual(['0.2.0']);
  expect(releases('no version here')).toEqual([]);
});
