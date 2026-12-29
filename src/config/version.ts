import { name, repository, version } from '../../package.json';

/**
 * package.json is the single source of truth for the application version.
 * The release script keeps package-lock.json and CHANGELOG.md in sync.
 */
export const APP_NAME = name;
export const APP_VERSION = version;
export const APP_VERSION_LABEL = `v${version}`;
export const REPOSITORY_URL = repository.url.replace(/^git\+/, '').replace(/\.git$/, '');
export const RELEASE_URL = `${REPOSITORY_URL}/releases/tag/${APP_VERSION_LABEL}`;
