import * as FileSystem from 'expo-file-system/legacy';

export interface XtreamCredentials {
  id: string;
  playlistName: string;
  serverUrl: string;
  username: string;
  password: string;
}

interface StoredIptvState {
  accounts: XtreamCredentials[];
  activeAccountId: string | null;
}

function makeAccountId(serverUrl: string, username: string): string {
  const cleanUrl = serverUrl.trim().replace(/\/+$/, '').toLowerCase();
  const cleanUser = username.trim().toLowerCase();
  return `${cleanUrl}::${cleanUser}`;
}

function deriveFallbackPlaylistName(serverUrl: string, username: string): string {
  try {
    const host = serverUrl.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0];
    return host || username || 'IPTV Playlist';
  } catch {
    return username || 'IPTV Playlist';
  }
}

class IptvCredentialsStore {
  private state: StoredIptvState = { accounts: [], activeAccountId: null };
  private hydrated = false;

  private getFilePath(): string | null {
    if (!FileSystem.documentDirectory) return null;
    return `${FileSystem.documentDirectory}goalcast_iptv_credentials.json`;
  }

  private async persist(): Promise<void> {
    try {
      const path = this.getFilePath();
      if (path) {
        await FileSystem.writeAsStringAsync(path, JSON.stringify(this.state));
      }
    } catch (err) {
      console.warn('[IptvCredentialsStore] Failed to persist credentials:', err);
    }
  }

  public async load(): Promise<{
    accounts: XtreamCredentials[];
    activeAccount: XtreamCredentials | null;
  }> {
    if (this.hydrated) {
      return {
        accounts: this.getAccounts(),
        activeAccount: this.getActive()
      };
    }

    try {
      const path = this.getFilePath();
      if (path) {
        const info = await FileSystem.getInfoAsync(path);
        if (info.exists) {
          const raw = await FileSystem.readAsStringAsync(path);
          const parsed = JSON.parse(raw);

          if (Array.isArray(parsed?.accounts)) {
            const accounts: XtreamCredentials[] = parsed.accounts
              .filter((a: any) => a?.serverUrl && a?.username && a?.password)
              .map((a: any) => {
                const serverUrl = String(a.serverUrl).trim().replace(/\/+$/, '');
                const username = String(a.username).trim();
                return {
                  id: String(a.id || makeAccountId(serverUrl, username)),
                  playlistName:
                    String(a.playlistName || '').trim() ||
                    deriveFallbackPlaylistName(serverUrl, username),
                  serverUrl,
                  username,
                  password: String(a.password)
                };
              });
            const activeId =
              typeof parsed.activeAccountId === 'string' &&
              accounts.some((a) => a.id === parsed.activeAccountId)
                ? parsed.activeAccountId
                : null;
            this.state = { accounts, activeAccountId: activeId };
          } else if (parsed?.serverUrl && parsed?.username && parsed?.password) {
            // Migrate legacy single-account file automatically
            const serverUrl = String(parsed.serverUrl).trim().replace(/\/+$/, '');
            const username = String(parsed.username).trim();
            const migrated: XtreamCredentials = {
              id: makeAccountId(serverUrl, username),
              playlistName:
                String(parsed.playlistName || '').trim() ||
                deriveFallbackPlaylistName(serverUrl, username),
              serverUrl,
              username,
              password: String(parsed.password)
            };
            this.state = { accounts: [migrated], activeAccountId: migrated.id };
          }
        }
      }
    } catch (err) {
      console.warn('[IptvCredentialsStore] Failed to load credentials:', err);
    }

    this.hydrated = true;
    return {
      accounts: this.getAccounts(),
      activeAccount: this.getActive()
    };
  }

  public getAccounts(): XtreamCredentials[] {
    return this.state.accounts.map((a) => ({ ...a }));
  }

  public getActive(): XtreamCredentials | null {
    if (!this.state.activeAccountId) return null;
    const found = this.state.accounts.find((a) => a.id === this.state.activeAccountId);
    return found ? { ...found } : null;
  }

  public async saveAccount(
    input: Omit<XtreamCredentials, 'id'> & { id?: string }
  ): Promise<{ accounts: XtreamCredentials[]; activeAccount: XtreamCredentials }> {
    const serverUrl = input.serverUrl.trim().replace(/\/+$/, '');
    const username = input.username.trim();
    const playlistName =
      input.playlistName.trim() || deriveFallbackPlaylistName(serverUrl, username);
    const id = input.id || makeAccountId(serverUrl, username);

    const record: XtreamCredentials = {
      id,
      playlistName,
      serverUrl,
      username,
      password: input.password
    };

    const existingIdx = this.state.accounts.findIndex((a) => a.id === id);
    if (existingIdx >= 0) {
      this.state.accounts[existingIdx] = record;
    } else {
      this.state.accounts.push(record);
    }
    this.state.activeAccountId = id;
    this.hydrated = true;
    await this.persist();
    return {
      accounts: this.getAccounts(),
      activeAccount: { ...record }
    };
  }

  public async setActiveAccount(id: string | null): Promise<XtreamCredentials | null> {
    this.state.activeAccountId =
      id && this.state.accounts.some((a) => a.id === id) ? id : null;
    this.hydrated = true;
    await this.persist();
    return this.getActive();
  }

  public async removeAccount(id: string): Promise<{
    accounts: XtreamCredentials[];
    activeAccount: XtreamCredentials | null;
  }> {
    this.state.accounts = this.state.accounts.filter((a) => a.id !== id);
    if (this.state.activeAccountId === id) {
      this.state.activeAccountId = this.state.accounts[0]?.id ?? null;
    }
    this.hydrated = true;
    await this.persist();
    return {
      accounts: this.getAccounts(),
      activeAccount: this.getActive()
    };
  }
}

export const iptvCredentialsStore = new IptvCredentialsStore();
