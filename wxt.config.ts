import { defineConfig } from 'wxt';

export default defineConfig({
    modules: ['@wxt-dev/module-react'],
    manifest: {
        name: 'BTMS - Better Tab Management System',
        version: '0.1.0',
        description: 'AI-powered browser session management',
        permissions: ['tabs', 'storage', 'tabGroups', 'sidePanel', 'alarms'],
        optional_host_permissions: ['http://localhost/*', 'http://127.0.0.1/*', 'https://*/*'],
        icons: {
            16: 'icon/16.png',
            32: 'icon/32.png',
            48: 'icon/48.png',
            128: 'icon/128.png'
        },
        options_ui: {
            page: 'options.html',
            open_in_tab: true
        },
        side_panel: {
            default_path: 'sidepanel.html'
        },
        action: {
            default_title: 'BTMS - Open Session Manager',
            default_icon: {
                16: 'icon/16.png',
                32: 'icon/32.png',
                48: 'icon/48.png',
                128: 'icon/128.png'
            }
            // No default_popup - this allows action.onClicked to fire
        }
    }
});
