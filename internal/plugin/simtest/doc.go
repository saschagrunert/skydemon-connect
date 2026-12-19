// Package simtest flies whole flight sessions as a test: the EFB app's
// script and the route plugin's, as generated, together in one simulated
// sim on one virtual clock, see world.js. Its first tier asks a scripted
// stand-in for SkyDemonConnect, in node alone: the files named *.test.js,
// which make test-js runs. Its second tier, this package's Go test, asks
// the real route server and flight tracker, on the same virtual time. See
// docs/development.md.
package simtest
