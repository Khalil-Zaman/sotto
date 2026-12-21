# Push forwarder

One stateless function. The app sends it an already encrypted and signed notification, and it passes
that to Apple, Google, Mozilla or Microsoft. It has no keys, database or logs of its own. The host and
the push service still see IP addresses, sizes and timing.

Deploy this folder (Vercel shown, any host with `fetch` handlers works):

```sh
cd push-forwarder
vercel deploy --prod   # set ALLOWED_ORIGIN to the app's origin, for example https://example.github.io
```

Then build the app with `VITE_PUSH_ORIGIN` set to the deployed origin.
