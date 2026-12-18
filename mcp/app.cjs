import('./server.js')
  .then((m) => m.start())
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
