import { createVuetify } from 'vuetify'

export const vuetify = createVuetify({
  theme: {
    defaultTheme: 'radioPulse',
    themes: {
      radioPulse: {
        dark: true,
        colors: {
          background: '#08080f',
          surface: '#12131c',
          'surface-bright': '#1c1f2c',
          'surface-variant': '#262a3b',
          primary: '#7c5cff',
          secondary: '#00d48a',
          success: '#00d48a',
          warning: '#f0b13a',
          error: '#ff5f78',
          info: '#54b9ff',
          'on-background': '#f7f8ff',
          'on-surface': '#f7f8ff'
        }
      }
    }
  },
  defaults: {
    VCard: {
      rounded: 'xl',
      elevation: 0
    },
    VBtn: {
      rounded: 'xl',
      elevation: 0
    },
    VTextField: {
      variant: 'solo-filled',
      density: 'comfortable',
      hideDetails: true
    }
  }
})
