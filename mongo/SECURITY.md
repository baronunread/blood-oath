# Security

## Report a vulnerability

[Report it privately on GitHub](https://github.com/infinitytmbots/mongo.blood/security/advisories/new). Please don't open an issue or a pull request for it, because everyone can read those.

Tell us the version of mongo and of Blood, what someone could do with it, and the smallest code or input that shows it. Leave out real passwords and data.

## Which versions get fixes

The newest release. Fixes come as a new version, and [the changelog](CHANGELOG.md) says what was wrong.

## What counts

For example:

- a password or a document ends up in a log, or in an error that says it hides it
- a connection with TLS goes on without encryption, or with a certificate that isn't valid
- a server that doesn't know the password passes the login with SCRAM
- something that the server sends can crash the program, or make it use far more memory than a document may have

Something in MongoDB goes to [MongoDB](https://www.mongodb.com/docs/manual/tutorial/create-a-vulnerability-report/). Something in Blood itself goes to [the Blood team](https://github.com/anomalyco/blood). If you aren't sure, report it here.

## What you should know

Nobody has audited Blood's TLS and cryptography yet, so don't use this in production. [Security and limits](docs/security-and-limits.md) says what the driver checks and what it leaves to you.
