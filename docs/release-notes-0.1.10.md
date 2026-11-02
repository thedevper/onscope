# onscope 0.1.10 release notes

- **worker:** signs through keyboxd (`use-keyboxd`, the GnuPG 2.4 default). The sandbox gets the keyboxd socket next to the agent socket ([#11](https://github.com/thedevper/onscope/issues/11)).

After upgrading, run `worker.mjs --master-settings` again and restart the master.
