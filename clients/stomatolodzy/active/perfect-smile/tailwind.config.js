// Konfiguracja Tailwind v3 dla css/tw.css (odtwarza dawny inline `tailwind.config` z index.html).
// Plik NIE trafia do publikacji (build.sh kopiuje tylko allowlistę). Po zmianie klas w index.html lub js/ wygeneruj CSS od nowa
// (w katalogu strony; Tailwind instalujemy poza repo, node_modules nie wchodzi do repo):
//   printf '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n' > /tmp/tw-in.css
//   npx -p tailwindcss@3.4.17 tailwindcss -c tailwind.config.js -i /tmp/tw-in.css -o css/tw.css --minify
// Uwaga: klasy dodawane z JS muszą występować w content jako pełne literały (dsaas/client/*.js jest uwzględnione).
module.exports = {
  content: ['./index.html', './js/**/*.js', '../../../../dsaas/client/*.js'],
  theme: {
    extend: {
      colors: {
        bg: '#FFFFFF', surface: '#EFF8F7', ink: '#15211F', muted: '#4A5B58',
        accent: '#0F6F66', 'accent-dark': '#0B5A53', border: 'rgba(21,33,31,0.12)',
      },
      fontFamily: {
        display: ['Fraunces', 'Georgia', 'serif'],
        sans: ['"Work Sans"', 'system-ui', 'sans-serif'],
      },
      maxWidth: { content: '68rem' },
    },
  },
};
