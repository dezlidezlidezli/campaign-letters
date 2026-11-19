// Step-by-step guides shown in a pop-up. Screenshots are real captures of GitHub's pages
// (site/build/guide/*.png). Steps without a capture (CAPTCHA, emailed code) are said in words.
export const GUIDES = {
  github: {
    title: "Make the campaign's GitHub account",
    steps: [
      { img: "guide/gh-1-signup.png", title: "Open GitHub's sign-up page", text: `Go to <a href="https://github.com/signup" target="_blank" rel="noopener">github.com/signup</a>. Already signed in to your own GitHub? Use a private window. Sign up with an email, not "Continue with Google".` },
      { img: "guide/gh-2-email.png", title: "Email", text: `Use one you can open now. If it already has a GitHub account, add <code>+</code> and the campaign name before the <code>@</code>: <code>alex@gmail.com</code> becomes <code>alex+{account}@gmail.com</code>. Mail still reaches your inbox.` },
      { img: "guide/gh-3-password.png", title: "Password", text: `Save it where the rest of your group can find it, so the account outlives any one organiser.` },
      { img: "guide/gh-4-username.png", title: "Username: the campaign's name", text: `Type <code>{Account}</code>. It becomes the address <code>{account}.github.io</code>. A green tick means it's free.` },
      { img: "guide/gh-5-create.png", title: "Create account", text: `Leave the country as it is and the updates box unticked. Press <b>Create account</b>.` },
      { img: "guide/gh-6-code.png", title: "Enter the code", text: `GitHub may first show a short puzzle. Then it emails you an 8-digit code: open the email (check spam), type the code in and press <b>Continue</b>.` },
      { title: "Come back here", text: `If GitHub asks about plans, choose <b>Free</b> and skip the rest. Then come back to this tab and press <b>I've made it: check</b>.` },
    ],
  },
  upload: {
    title: "Put the page online by hand",
    steps: [
      { img: "guide/up-1-new.png", title: "Create the site's repository", text: `Signed in as the campaign account, go to <a href="https://github.com/new" target="_blank" rel="noopener">github.com/new</a>. Name it exactly <code>{account}.github.io</code>, keep it <b>Public</b>, and press <b>Create repository</b>.` },
      { img: "guide/up-2-upload.png", title: "Upload the two files", text: `On the new repository's page, click <b>uploading an existing file</b>. Unzip the download from this builder and drag <code>index.html</code> and <code>og-image.png</code> into the box. Press <b>Commit changes</b>.` },
      { img: "guide/up-3-pages.png", title: "Wait a minute, then open it", text: `GitHub publishes it automatically. After a minute or two, open <code>https://{account}.github.io</code>. To update the page later, upload the new files the same way; they replace the old ones.` },
    ],
  },
};
