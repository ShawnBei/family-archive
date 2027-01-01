# Family Archive · 家族档案

**[简体中文](README.zh-CN.md)** · [Get started](#get-started) · [Backups and upgrades (中文)](docs/maintenance.md)

Build a family tree on your own computer. Follow a branch to your grandmother, read the story of her first day as a tailor, and see where she opened her shop years later.

![Four generations of the Lin family, with the path from Lin He through her mother to her grandmother highlighted in the right panel](docs/screenshots/tree.png)

*The app is in Simplified Chinese. This guide pairs English instructions with the labels on screen. The people and stories shown here are fictional.*

## Explore the tree through someone else’s eyes

Select a person to see how you’re related. In the example above, Lin He (林禾) can trace the path through her mother to her maternal grandmother (外婆). Choose **设为中心** to see how everyone is related to the selected person. **回到我** brings you back.

Drag to move around, scroll to zoom, or collapse a branch with **−**. If you’ve recorded when relationships began or ended, enter a year under **查看年份** and choose **查看** to see the family as it was then.

## Keep the story behind a name

> On Grandma’s first day as an apprentice, her teacher handed her a scrap of cloth and asked her to sew a row of buttons in a straight line. She kept that scrap all her life.

Open **人物资料与经历** (profile and life events) to record a nickname, a short biography, or a memory in someone’s own words. A rough year is enough. If two relatives remember it differently, you can keep both accounts and their sources.

![Grandma’s profile with her childhood nickname, hometown and an oral history from around 1965](docs/screenshots/profile.png)

### Follow a family from place to place

In **城市足迹** (places), a move from Shaoxing to Hangzhou around 1978 appears alongside the opening of Grandma’s tailor shop in 1982. Select a person to follow their journey, or choose **全部人物** to see everyone’s. In **家庭照片** (family photos), you can attach a photo to a person or an event and record who supplied it.

![A timeline showing the move from Shaoxing to Hangzhou and the opening of the tailor shop](docs/screenshots/places.png)

## Get started

For a new archive, start [Docker Desktop](https://www.docker.com/products/docker-desktop/) or Docker Engine with Compose v2. If you already have an archive, [back it up before upgrading](docs/maintenance.md#本机灾备与恢复).

1. [Download the project](https://github.com/ShawnBei/family-tree/archive/refs/heads/main.zip), extract it and open a terminal in the folder containing `compose.yaml`. Keep this folder name so Docker can find your data next time.
2. Run `docker compose up -d --build --wait`. The first build needs an internet connection. After that, you can work offline.
3. Open [Family Archive](http://127.0.0.1:3210/) on this computer. Create the first administrator account with a password of at least 10 characters. **Keep it safe. There’s no password reset.**
4. Enter your name or nickname and choose **建立我的家族树**. Select your card, choose **添加亲属** (add a relative) and add a parent. You can fill in the rest later.

To pause, run `docker compose stop`. Resume with `docker compose start` in the same folder. **Never run `docker compose down -v`**. It deletes the archive and photos.

## Share with care

- **Invite a relative.** In **家人协作 → 成员授权**, choose who they can see and give them their invitation code privately. They can sign in on the same computer via **我有邀请码**. Members can suggest changes for review. Guests have read-only access.
- **Make a keepsake.** In **管理交接与导出 → 资料导出**, select a recipient and people to include. Save a printable web page or a GEDCOM 7 file for genealogy software. Check names, stories and photos before sharing.
- **Pass on the archive.** Invite a co-administrator or create an encrypted handover package. Store the passphrase separately. Private fields and unpublished material are excluded, so keep a [full local backup](docs/maintenance.md#本机灾备与恢复) as well.

Keep the service on this computer. Avoid public port forwarding and sign out before someone else uses the browser.
