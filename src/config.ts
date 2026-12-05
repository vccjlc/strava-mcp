import fs from 'fs/promises';
import path from 'path';
import os from 'os';

// Config file location: ~/.config/strava-mcp/config.json
const CONFIG_DIR = path.join(os.homedir(), '.config', 'strava-mcp');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

export interface StravaConfig {
    clientId?: string;
    clientSecret?: string;
    accessToken?: string;
    refreshToken?: string;
    expiresAt?: number;
}

/**
 * Ensures the config directory exists
 */
async function ensureConfigDir(): Promise<void> {
    try {
        await fs.mkdir(CONFIG_DIR, { recursive: true });
    } catch (error) {
        // Directory might already exist, that's fine
    }
}

/**
 * Loads config from the JSON file
 */
async function loadConfigFile(): Promise<StravaConfig> {
    try {
        const content = await fs.readFile(CONFIG_FILE, 'utf-8');
        return JSON.parse(content) as StravaConfig;
    } catch {
        return {};
    }
}

/**
 * Saves config to the JSON file (atomic: write temp file, then rename).
 * Atomicity matters because tools/block_adjuster.py reads/writes the same
 * file on a schedule; a torn read of a half-written file would lose tokens.
 */
export async function saveConfig(config: StravaConfig): Promise<void> {
    await ensureConfigDir();

    // Merge with existing config
    const existing = await loadConfigFile();
    const merged = { ...existing, ...config };

    const tmpFile = CONFIG_FILE + '.tmp';
    await fs.writeFile(tmpFile, JSON.stringify(merged, null, 2), 'utf-8');
    await fs.rename(tmpFile, CONFIG_FILE);
}

/**
 * Loads Strava configuration from multiple sources.
 *
 * Client credentials: environment variables take priority over the file
 * (they are static and supplied via .mcp.json).
 *
 * Tokens: the FILE takes priority over environment variables. The config
 * file is the single shared token store, also refreshed by
 * tools/block_adjuster.py. Strava ROTATES refresh tokens (each refresh
 * invalidates the previous refresh token), so any token cached in
 * process.env or OS-level env vars goes stale within hours and causes
 * unrecoverable 401s. Env tokens are only a fallback when the file has none.
 */
export async function loadConfig(): Promise<StravaConfig> {
    // Load from config file first
    const fileConfig = await loadConfigFile();

    const config: StravaConfig = {
        clientId: process.env.STRAVA_CLIENT_ID || fileConfig.clientId,
        clientSecret: process.env.STRAVA_CLIENT_SECRET || fileConfig.clientSecret,
        // File wins for tokens - see docstring above.
        accessToken: fileConfig.accessToken || process.env.STRAVA_ACCESS_TOKEN,
        refreshToken: fileConfig.refreshToken || process.env.STRAVA_REFRESH_TOKEN,
        expiresAt: fileConfig.expiresAt,
    };

    return config;
}

/**
 * Updates tokens in both the config file and process.env
 */
export async function updateTokens(accessToken: string, refreshToken: string, expiresAt?: number): Promise<void> {
    // Update process.env for current session
    process.env.STRAVA_ACCESS_TOKEN = accessToken;
    process.env.STRAVA_REFRESH_TOKEN = refreshToken;
    
    // Save to config file for persistence
    await saveConfig({
        accessToken,
        refreshToken,
        expiresAt,
    });
}

/**
 * Saves client credentials to the config file
 */
export async function saveClientCredentials(clientId: string, clientSecret: string): Promise<void> {
    await saveConfig({
        clientId,
        clientSecret,
    });
}

/**
 * Checks if we have the minimum required config for authentication
 */
export function hasClientCredentials(config: StravaConfig): boolean {
    return !!(config.clientId && config.clientSecret);
}

/**
 * Checks if we have valid tokens
 */
export function hasValidTokens(config: StravaConfig): boolean {
    return !!(config.accessToken && config.refreshToken);
}

/**
 * Gets the config file path (useful for display to users)
 */
export function getConfigPath(): string {
    return CONFIG_FILE;
}

/**
 * Clears all stored config (useful for logout/reset)
 */
export async function clearConfig(): Promise<void> {
    try {
        await fs.unlink(CONFIG_FILE);
    } catch {
        // File might not exist, that's fine
    }
}

/**
 * Clears only client credentials (clientId/clientSecret) while preserving tokens
 */
export async function clearClientCredentials(): Promise<void> {
    try {
        const existing = await loadConfigFile();
        delete existing.clientId;
        delete existing.clientSecret;
        await ensureConfigDir();
        await fs.writeFile(CONFIG_FILE, JSON.stringify(existing, null, 2), 'utf-8');
    } catch {
        // loadConfigFile handles missing/corrupted files internally (returns {}),
        // so this catch only covers writeFile failures (e.g. permission issues).
        // In that case, old credentials remain in config.json
        // the user will need to manually delete the file or fix permissions.
    }
}
