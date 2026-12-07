import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.pulse.app',
  appName: 'Pulse',
  webDir: 'public',
  server: {
    url: 'https://pulse-eta-one.vercel.app/',
    cleartext: false
  }
};

export default config;
