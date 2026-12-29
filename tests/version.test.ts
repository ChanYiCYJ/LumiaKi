import { describe, expect, it } from 'vitest';

import packageJson from '../package.json';
import { APP_NAME, APP_VERSION, APP_VERSION_LABEL, RELEASE_URL, REPOSITORY_URL } from '@/config/version';

describe('application version', () => {
  it('reads the version from package.json', () => {
    expect(APP_NAME).toBe(packageJson.name);
    expect(APP_VERSION).toBe(packageJson.version);
    expect(APP_VERSION_LABEL).toBe(`v${packageJson.version}`);
    expect(REPOSITORY_URL).toBe('https://github.com/ChanYiCYJ/LumiaKi');
    expect(RELEASE_URL).toBe(`https://github.com/ChanYiCYJ/LumiaKi/releases/tag/v${packageJson.version}`);
  });
});
