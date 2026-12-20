# Tuya: connect the existing irrigation controller (read-only)

You do these steps yourself. Keys go only into Railway Variables or the Integrations screen, never into chat, Git or Notion. Do not re-pair or reset the controller.

1. Open https://platform.tuya.com and sign in or create a developer account (free).
2. Cloud → Development → Create Cloud Project. Name: Smart Home. Industry: Smart Home. Development method: Smart Home. **Data center: the one matching your Smart Life account** (for Thailand check the account's region in the app; the Singapore or Central Europe center is typical) [Needs check]. If wrong, no devices will show.
3. Authorize the APIs the wizard suggests (Authorization, Device Status Notification, IoT Core, Smart Home Scene Linkage / Device Management). Read-only use needs only device list and status.
4. Project Overview → copy **Access ID** and **Access Secret** (secret hidden by default).
5. Devices → Link Tuya App Account → Add App Account: scan the QR code with the Smart Life/Tuya Smart app (Me → scan icon). Choose **Read Only**-level access if offered (automatic permission). The controller stays paired to your app account; nothing is re-paired.
6. In the Devices tab, copy the **UID** of your linked app account.
7. Enter Access ID, Access Secret, UID and the data-center API host in Smart Home → Settings → Integrations → Tuya (or as `TUYA_*` Railway variables).
Free-tier limits and renewal of the trial cloud subscription [Needs check].
