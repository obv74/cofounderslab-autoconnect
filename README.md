# CoFoundersLab Auto Connect

Sends connection requests with your own message from the CoFoundersLab search page.

## Install

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose this folder.
3. The settings page opens. Fill in your message, and your email and password if you want automatic login. Save.

Keep this folder where it is: Chrome loads the extension from it.

## Use

1. Optional: open <https://cofounderslab.com/search> and set filters. The bot starts from that tab and keeps them.
2. Click the extension icon, then **Preview** to list who would be invited on this page. Nothing is sent.
3. Set **Start from page** if you want a different page. It is filled in with the page you are on, or the last one the bot worked on.
4. Click **Start**. Stop it from the icon or from the box at the bottom left of the page.

Keep the CoFoundersLab tab visible while it runs. Chrome slows down hidden tabs.

If you start it from any other tab, it opens a new one and continues from the last search page it worked on.

## Hourly limit

CoFoundersLab allows 50 connection requests an hour. When its limit message appears, the bot waits 70 minutes, reloads the page, tries the same person again and carries on. It repeats this until you stop it. Change the wait in Settings. Leave the tab open and the computer awake.

## When it stops

- Your daily limit is reached, if you set one in Settings, or there are no more pages.
- Login fails once. It does not retry, so your account is not locked.
- Three problems happen in a row, for example when the site refuses more invites.
- You close the tab or restart the browser.

## Good to know

- CoFoundersLab's Terms of Use forbid automated access and unsolicited promotion. Using this can get your account restricted.
- The password is saved unencrypted in your Chrome profile on this computer.
- Do not use **Cancel** in the site's invite popup: it sends the invitation. Reload the page instead.
- After changing any file here, click the reload icon on the extension's card in `chrome://extensions`. The version next to the title in the popup shows which one is running.
