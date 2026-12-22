UUID = auto-brightness-sync@shakerbr
INSTALL_DIR = $(HOME)/.local/share/gnome-shell/extensions/$(UUID)
BUNDLE = $(UUID).shell-extension.zip

.PHONY: all check schemas pack install uninstall clean

all: install

check:
	node --check extension.js
	node --check prefs.js

schemas:
	glib-compile-schemas schemas

pack: schemas
	gnome-extensions pack . --force \
		--schema=schemas/org.gnome.shell.extensions.auto-brightness-sync.gschema.xml \
		--extra-source=icons \
		--extra-source=stylesheet.css \
		-o .

install: pack
	gnome-extensions install --force $(BUNDLE)
	@echo "Installed $(UUID). Log out and back in on Wayland, then run: gnome-extensions enable $(UUID)"

uninstall:
	gnome-extensions uninstall $(UUID)

clean:
	rm -f $(BUNDLE) schemas/gschemas.compiled
