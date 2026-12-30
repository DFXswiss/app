// Sets up the BitBox02 firmware simulators of the harness (compose.yml, bitbox02-*) before a page connects to one, with
// the maker's own library. Every argument is `<published|own>=<host>:<port>`:
//   - published: the seed every simulator of the maker restores on request, a public test seed;
//   - own: a new wallet with a random seed of its own, as a customer sets up a new device.
//
// A simulator that has a seed already is left as it is. Each one is printed with its firmware and its master
// fingerprint; the first failure ends the program with status 1.
package main

import (
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"os"
	"strings"
	"time"

	"github.com/BitBoxSwiss/bitbox02-api-go/api/firmware"
	"github.com/BitBoxSwiss/bitbox02-api-go/api/firmware/mocks"
	"github.com/BitBoxSwiss/bitbox02-api-go/communication/u2fhid"
)

const (
	// The command byte of the firmware's messages in the HID framing.
	firmwareCommand = 0x80 + 0x40 + 0x01
	// 24 recovery words.
	seedBytes = 32
	// One simulator answers at once; this only ends a start that would otherwise hang.
	limit = 2 * time.Minute
)

func seed(kind, address string) error {
	connection, err := net.DialTimeout("tcp", address, limit)
	if err != nil {
		return err
	}
	if err := connection.SetDeadline(time.Now().Add(limit)); err != nil {
		return err
	}
	// The mocks are the maker's: a configuration that remembers no pairing and a logger that writes nothing.
	device := firmware.NewDevice(
		nil, nil, &mocks.Config{}, u2fhid.NewCommunication(connection, firmwareCommand), &mocks.Logger{},
	)
	defer device.Close()

	if err := device.Init(); err != nil {
		return err
	}
	device.ChannelHashVerify(true)
	switch status := device.Status(); status {
	case firmware.StatusInitialized:
	case firmware.StatusUninitialized:
		if err := setUp(device, kind); err != nil {
			return err
		}
	default:
		return fmt.Errorf("the simulator is %s after the pairing", status)
	}

	fingerprint, err := device.RootFingerprint()
	if err != nil {
		return err
	}
	fmt.Printf("%s: firmware %s, %s seed, fingerprint %s\n", address, device.Version(), kind, hex.EncodeToString(fingerprint))
	return nil
}

func setUp(device *firmware.Device, kind string) error {
	switch kind {
	case "published":
		return device.RestoreFromMnemonic()
	case "own":
		if err := device.SetPassword(seedBytes); err != nil {
			return err
		}
		// The setup of a new wallet ends with its backup; only then the device counts as initialized.
		return device.CreateBackup()
	default:
		return errors.New("the kind of a seed is published or own")
	}
}

func main() {
	for _, argument := range os.Args[1:] {
		kind, address, found := strings.Cut(argument, "=")
		if !found {
			fmt.Fprintf(os.Stderr, "%s: not <published|own>=<host>:<port>\n", argument)
			os.Exit(1)
		}
		if err := seed(kind, address); err != nil {
			fmt.Fprintf(os.Stderr, "%s: %v\n", address, err)
			os.Exit(1)
		}
	}
}
