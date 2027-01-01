# supabase-js lokalnie

`supabase-js-2.116.0.js` to `@supabase/supabase-js@2.116.0` (MIT) razem z auth/postgrest/realtime/storage/functions-js 2.116.0, zbundlowane do jednego pliku ESM (eksportuje tylko `createClient`). Wersja ta sama co dotąd z jsDelivr.

Źródło: pakiet npm `@supabase/supabase-js@2.116.0` (integrity `sha512-YyWmKXt2NspV9iO8FPnlswUFJIRnrLd3oTCb+3ZyYRuKZtBH0xCUDgnUqoyA0fGUxpM/UhfwDjYf/dht/9bp7g==`).

Odtworzenie (w pustym katalogu poza repo):

```
npm i @supabase/supabase-js@2.116.0 esbuild
echo "export { createClient } from '@supabase/supabase-js';" > entry.js
npx esbuild entry.js --bundle --format=esm --platform=browser --target=es2020 --minify --legal-comments=none --outfile=supabase-js-2.116.0.js
```

(użyty esbuild 0.28.2; plik w repo ma jeszcze jednoliniowy komentarz-baner na początku). Aktualizacja: nowy plik `supabase-js-<wersja>.js`, zmiana importu w `../supabase-client.js`, usunięcie starego pliku.
