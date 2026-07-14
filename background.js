// background.js

let activeCfTabId = null;
let latestSubmissionResult = null; // Stores the result for React to fetch
let watcherInjectedUrl = null; // State flag to prevent double-injections on the same page

chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
    // --- 1. HANDLE SUBMISSION TRIGGER FROM REACT ---
    if (message.action === "SUBMIT_TO_CODEFORCES") {
        console.log("🚀 [React Trigger] Stitched Source Code Received. Launching pipeline...");

        // Reset previous states
        latestSubmissionResult = null;
        watcherInjectedUrl = null; 

        const contestId = message.contestId;
        const problemIndex = message.problemIndex;
        const isContest = message.isContest;
        
        const cfSubmitUrl = isContest 
            ? `https://codeforces.com/contest/${contestId}/submit/${problemIndex}` 
            : `https://codeforces.com/problemset/submit`;

        console.log(`🔗 [Navigation] Opening tab for URL: ${cfSubmitUrl}`);

        chrome.tabs.create({ url: cfSubmitUrl, active: true }, (newTab) => {
            activeCfTabId = newTab.id; 

            chrome.tabs.onUpdated.addListener(function listener(tabId, info) {
                if (tabId === newTab.id && info.status === 'complete') {
                    chrome.tabs.onUpdated.removeListener(listener);
                    console.log(`💉 [Injection] Injecting form filler into Tab ${tabId}`);
                    chrome.scripting.executeScript({
                        target: { tabId: newTab.id },
                        func: automateCodeforcesSubmit,
                        args: [message.sourceCode, problemIndex, message.language, contestId]
                    });
                }
            });
        });

        sendResponse({ status: "processing" });
    }

    // --- 2. HANDLE POLLING REQUESTS FROM REACT ---
    if (message.action === "POLL_RESULT") {
        sendResponse({ result: latestSubmissionResult });
    }

    return true;
});

// --- 3. DETECT REDIRECT TO STATUS PAGE ---
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (tabId === activeCfTabId) {
        // Log every single status change for debugging
        if (changeInfo.status) {
            console.log(`🔄 [Tab Update] Status: ${changeInfo.status} | URL: ${tab.url}`);
        }

        if (changeInfo.status === 'complete' && tab.url) {
            // Check for general status OR contest /my page using Regex
            const isGeneralStatus = tab.url.includes('/status');
            const isContestMy = tab.url.match(/\/contest\/\d+\/my/); 

            if (isGeneralStatus || isContestMy) {
                // Prevent injecting multiple times on the same result page
                if (watcherInjectedUrl !== tab.url) {
                    console.log(`👀 [Match] Target result page detected: ${tab.url}. Injecting Watcher...`);
                    watcherInjectedUrl = tab.url; // Lock injection for this URL

                    chrome.scripting.executeScript({
                        target: { tabId: activeCfTabId },
                        func: watchSubmissionStatus
                    });
                } else {
                    console.log(`🛡️ [Skip] Watcher already injected for this URL.`);
                }
            }
        }
    }
});

// --- 4. RECEIVE FINAL VERDICT FROM SCRAPER ---
chrome.runtime.onMessage.addListener((message) => {
    if (message.action === "CF_VERDICT_FINAL") {
        latestSubmissionResult = message.payload;
        console.log("🎉 [Background] Final Verdict saved:", latestSubmissionResult);
    }
});


// ==========================================
// INJECTED SCRIPT 1: The Form Filler
// ==========================================
function automateCodeforcesSubmit(code, problemIndex, language, contestId) {
    console.log("🤖 [Injected Form Filler] Script started...");

    const languageMap = {
        "c": "43", "cpp": "91", "cpp23": "91", "cpp20": "89", "cpp17": "54",
        "java": "87", "java21": "87", "java8": "36", "python": "31",
        "python3": "31", "javascript": "34", "node": "55", "go": "32",
        "rust": "98", "kotlin": "99"
    };

    const contestProblemSelect = document.querySelector('select[name="submittedProblemIndex"]');
    const problemInput = document.querySelector('input[name="submittedProblemCode"]');
    const lang = document.querySelector('select[name="programTypeId"]');
    const source = document.querySelector("#sourceCodeTextarea");

    if (!lang || !source) {
        console.error("❌ [Injected Form Filler] Required form elements not found.");
        return;
    }

    if (contestProblemSelect) {
        contestProblemSelect.value = problemIndex.toUpperCase();
        contestProblemSelect.dispatchEvent(new Event("change", { bubbles: true }));
        console.log("✅ Set Contest Problem:", problemIndex);
    } else if (problemInput) {
        const fullProblemCode = `${contestId}${problemIndex}`.toUpperCase();
        problemInput.value = fullProblemCode;
        problemInput.dispatchEvent(new Event("input", { bubbles: true }));
        problemInput.dispatchEvent(new Event("change", { bubbles: true }));
        console.log("✅ Set General Problem:", fullProblemCode);
    } else {
        console.error("❌ [Injected Form Filler] Could not find problem selection field.");
        return;
    }

    const langId = languageMap[language.toLowerCase()] || "91";
    lang.value = langId;
    lang.dispatchEvent(new Event("change", { bubbles: true }));
    console.log("✅ Set Language ID:", lang.value);

    source.value = code;
    source.dispatchEvent(new Event("input", { bubbles: true }));
    source.dispatchEvent(new Event("change", { bubbles: true }));
    console.log("✅ Set Source Code (Length:", source.value.length, ")");

    const submitButton = document.querySelector('input[name="submit"], input#singlePageSubmitButton');

    if (!submitButton) {
        console.error("❌ [Injected Form Filler] Submit button not found.");
        return;
    }

    console.log("🚀 [Injected Form Filler] All fields set. Clicking submit!");
    
    // Make sure this is uncommented in your final build so it actually submits!
    // submitButton.click(); 
}

// ==========================================
// INJECTED SCRIPT 2: The Status Scraper
// ==========================================
function watchSubmissionStatus() {
    console.log(`🕵️‍♂️ [Injected Watcher] Running on: ${window.location.href}`);
    
    if (window.cfWatcherInterval) clearInterval(window.cfWatcherInterval);

    let stuckCounter = 0;

    window.cfWatcherInterval = setInterval(() => {
        const firstRow = document.querySelector('table.status-frame-datatable tr[data-submission-id]');
        if (!firstRow) {
            console.log("⏳ [Injected Watcher] Waiting for submission table to render...");
            return;
        }

        const verdictCell = firstRow.querySelector('td:nth-child(6)');
        if (!verdictCell) {
            console.log("❌ [Injected Watcher] Could not find the verdict column (td:nth-child(6)).");
            return;
        }

        const verdictText = verdictCell.textContent.replace(/\s+/g, ' ').trim();
        console.log("🔍 [Injected Watcher] Current Verdict:", verdictText);

        if (!verdictText || verdictText.includes("queue") || verdictText.includes("Running") || verdictText.includes("Testing") || verdictText.includes("Compiling")) {
            stuckCounter++;
            if (stuckCounter > 10) {
                console.log("🔄 [Injected Watcher] Codeforces UI seems stuck. Forcing a refresh...");
                clearInterval(window.cfWatcherInterval);
                window.location.reload(); 
            }
            return; 
        }

        clearInterval(window.cfWatcherInterval);
        console.log("🎉 [Injected Watcher] Judging finished! Final Verdict:", verdictText);

        const submissionId = firstRow.getAttribute('data-submission-id');
        const timeConsumed = firstRow.querySelector('td:nth-child(7)')?.textContent.trim() || "0 ms";
        const memoryConsumed = firstRow.querySelector('td:nth-child(8)')?.textContent.trim() || "0 KB";

        const resultObj = {
            id: submissionId,
            verdict: verdictText,
            time: timeConsumed,
            memory: memoryConsumed,
            allPassed: verdictText.includes("Accepted") || verdictText.includes("OK") || verdictText.includes("Pretests passed")
        };

        chrome.runtime.sendMessage({ action: "CF_VERDICT_FINAL", payload: resultObj });

    }, 1000);
}