use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

#[cfg(not(windows))]
use std::time::Duration;
#[cfg(not(windows))]
use wait_timeout::ChildExt;

/// Prevents background CLI subprocesses (`git`, `gh`, `tasklist`, `orca`) from
/// flashing transient console windows on Windows GUI builds. No-op on Unix.
pub fn configure_bg_command(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

/// Strips a Windows extended-length verbatim prefix (`\\?\UNC\server\share` ->
/// `\\server\share`, `\\?\C:\foo` -> `C:\foo`) from a raw string slice.
pub fn strip_verbatim_prefix_str(raw: &str) -> String {
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        rest.to_owned()
    } else {
        raw.to_owned()
    }
}

/// Strips Windows `\\?\` / `\\?\UNC\` verbatim prefix returned by `fs::canonicalize()`
/// so `explorer.exe`, `git.exe`, IDE launch arguments, and path comparisons work cleanly.
/// No-op on Unix.
pub fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        let raw = path.to_string_lossy();
        if raw.starts_with(r"\\?\") {
            return PathBuf::from(strip_verbatim_prefix_str(&raw));
        }
        path.to_path_buf()
    }
    #[cfg(not(windows))]
    {
        path.to_path_buf()
    }
}

/// Canonicalizes `path` and strips any Windows verbatim `\\?\` prefix.
pub fn canonicalize_clean(path: &Path) -> std::io::Result<PathBuf> {
    path.canonicalize().map(|p| strip_verbatim_prefix(&p))
}

/// Searches `PATH` for an executable file matching `bin_name`.
pub fn find_in_path(bin_name: &str) -> Option<PathBuf> {
    let path_var = env::var_os("PATH")?;
    for dir in env::split_paths(&path_var) {
        if dir.as_os_str().is_empty() {
            continue;
        }
        let candidate = dir.join(bin_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

/// Locates the `git` binary across macOS, Windows, and Linux.
pub fn find_git() -> PathBuf {
    #[cfg(not(windows))]
    {
        let usr_git = Path::new("/usr/bin/git");
        if usr_git.is_file() {
            return usr_git.to_path_buf();
        }
        if let Some(found) = find_in_path("git") {
            return found;
        }
        PathBuf::from("git")
    }
    #[cfg(windows)]
    {
        if let Some(found) = find_in_path("git.exe") {
            return found;
        }
        let mut candidates = Vec::new();
        for env_key in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"] {
            if let Some(base) = env::var_os(env_key).filter(|v| !v.is_empty()) {
                let base = PathBuf::from(base);
                candidates.push(base.join(r"Git\cmd\git.exe"));
                candidates.push(base.join(r"Git\bin\git.exe"));
            }
        }
        if let Some(local) = env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()) {
            candidates.push(PathBuf::from(local).join(r"Programs\Git\cmd\git.exe"));
        }
        candidates.push(PathBuf::from(r"C:\Program Files\Git\cmd\git.exe"));
        candidates.push(PathBuf::from(r"C:\Program Files (x86)\Git\cmd\git.exe"));
        for p in candidates {
            if p.is_file() {
                return p;
            }
        }
        PathBuf::from("git.exe")
    }
}

/// Locates the GitHub CLI (`gh`) binary if installed.
pub fn find_gh() -> Option<PathBuf> {
    #[cfg(not(windows))]
    {
        for candidate in ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"] {
            let p = Path::new(candidate);
            if p.is_file() {
                return Some(p.to_path_buf());
            }
        }
        if let Some(found) = find_in_path("gh") {
            return Some(found);
        }
        let which = Path::new("/usr/bin/which");
        if which.is_file() {
            let mut child = Command::new(which)
                .arg("gh")
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::null())
                .spawn()
                .ok()?;
            let mut out_pipe = child.stdout.take()?;
            let reader = std::thread::spawn(move || {
                use std::io::Read;
                let mut buf = Vec::new();
                let _ = out_pipe.read_to_end(&mut buf);
                String::from_utf8_lossy(&buf).trim().to_owned()
            });
            match child.wait_timeout(Duration::from_secs(2)).ok().flatten() {
                Some(status) if status.success() => {
                    let out = reader.join().ok()?;
                    let p = PathBuf::from(out);
                    if p.is_file() {
                        return Some(p);
                    }
                }
                Some(_) => {
                    let _ = reader.join();
                }
                None => {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = reader.join();
                }
            }
        }
        None
    }
    #[cfg(windows)]
    {
        if let Some(found) = find_in_path("gh.exe") {
            return Some(found);
        }
        let mut candidates = Vec::new();
        for env_key in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"] {
            if let Some(base) = env::var_os(env_key).filter(|v| !v.is_empty()) {
                candidates.push(PathBuf::from(base).join(r"GitHub CLI\gh.exe"));
            }
        }
        if let Some(local) = env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()) {
            candidates.push(PathBuf::from(local).join(r"Programs\GitHub CLI\gh.exe"));
        }
        candidates.push(PathBuf::from(r"C:\Program Files\GitHub CLI\gh.exe"));
        candidates.push(PathBuf::from(r"C:\Program Files (x86)\GitHub CLI\gh.exe"));
        candidates.into_iter().find(|p| p.is_file())
    }
}

/// Safe null hooks directory for read-only / non-interactive `git -c core.hooksPath=...`.
pub const fn git_null_hooks_path() -> &'static str {
    #[cfg(windows)]
    {
        "NUL"
    }
    #[cfg(not(windows))]
    {
        "/dev/null"
    }
}

/// Resolves the per-user application data directory for `service`.
pub fn app_data_dir(home: &Path, service: &str) -> PathBuf {
    #[cfg(target_os = "macos")]
    {
        home.join("Library/Application Support").join(service)
    }
    #[cfg(windows)]
    {
        env::var_os("APPDATA")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join("AppData").join("Roaming"))
            .join(service)
    }
    #[cfg(all(not(target_os = "macos"), not(windows)))]
    {
        env::var_os("XDG_DATA_HOME")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".local/share"))
            .join(service)
    }
}

/// Returns `true` if `meta` represents a symbolic link or Windows NTFS reparse point / junction.
pub fn is_symlink_or_reparse(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        meta.file_type().is_symlink() || (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0
    }
    #[cfg(not(windows))]
    {
        meta.file_type().is_symlink()
    }
}

#[cfg(windows)]
mod win_handle {
    use std::{
        fs::{File, OpenOptions},
        io,
        os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
        path::Path,
    };

    const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x0010;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
    const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
    const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;

    #[repr(C)]
    #[derive(Default)]
    pub struct ByHandleFileInformation {
        pub dw_file_attributes: u32,
        pub ft_creation_time: [u32; 2],
        pub ft_last_access_time: [u32; 2],
        pub ft_last_write_time: [u32; 2],
        pub dw_volume_serial_number: u32,
        pub n_file_size_high: u32,
        pub n_file_size_low: u32,
        pub n_number_of_links: u32,
        pub n_file_index_high: u32,
        pub n_file_index_low: u32,
    }

    extern "system" {
        fn GetFileInformationByHandle(
            h_file: *mut core::ffi::c_void,
            lp_file_information: *mut ByHandleFileInformation,
        ) -> i32;
    }

    pub fn query_handle(file: &File) -> io::Result<ByHandleFileInformation> {
        let mut info = ByHandleFileInformation::default();
        let ok = unsafe { GetFileInformationByHandle(file.as_raw_handle() as *mut _, &mut info) };
        if ok != 0 {
            Ok(info)
        } else {
            Err(io::Error::last_os_error())
        }
    }

    pub fn path_file_id(path: &Path) -> Option<String> {
        let file = OpenOptions::new()
            .access_mode(0)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)
            .ok()?;
        let info = query_handle(&file).ok()?;
        let idx = ((info.n_file_index_high as u64) << 32) | (info.n_file_index_low as u64);
        if idx == 0 {
            return None;
        }
        Some(format!("{}:{idx}", info.dw_volume_serial_number))
    }

    pub fn is_independent_regular_file(file: &File) -> bool {
        let Ok(info) = query_handle(file) else {
            return false;
        };
        (info.dw_file_attributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)) == 0
            && info.n_number_of_links == 1
    }
}

#[cfg(windows)]
pub fn windows_file_identity(path: &Path) -> std::io::Result<String> {
    let m = path.symlink_metadata()?;
    if let Some(fid) = win_handle::path_file_id(path) {
        return Ok(fid);
    }
    let resolved = if is_symlink_or_reparse(&m) {
        strip_verbatim_prefix(path)
    } else {
        canonicalize_clean(path).unwrap_or_else(|_| strip_verbatim_prefix(path))
    };
    Ok(resolved.to_string_lossy().replace('/', "\\").to_lowercase())
}

#[cfg(windows)]
pub fn is_independent_regular_file(file: &fs::File) -> bool {
    win_handle::is_independent_regular_file(file)
}
