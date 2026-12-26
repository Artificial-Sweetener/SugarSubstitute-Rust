#    SugarCubes - composable workflow units for ComfyUI
#    Copyright (C) 2026  Artificial Sweetener and contributors
#
#    This program is free software: you can redistribute it and/or modify
#    it under the terms of the GNU Affero General Public License as published by
#    the Free Software Foundation, either version 3 of the License, or
#    (at your option) any later version.
#
#    This program is distributed in the hope that it will be useful,
#    but WITHOUT ANY WARRANTY; without even the implied warranty of
#    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
#    GNU Affero General Public License for more details.
#
#    You should have received a copy of the GNU Affero General Public License
#    along with this program.  If not, see <https://www.gnu.org/licenses/>.
"""Verify compatibility launcher startup against incomplete and terminated native hosts."""

import io
import subprocess
from http.client import BadStatusLine
from unittest.mock import Mock, patch

import pytest

from tools.compatibility.host import wait_for_host


def test_echoed_request_during_startup_does_not_abort_a_healthy_host() -> None:
    process = Mock()
    process.poll.return_value = None
    process.wait.side_effect = subprocess.TimeoutExpired("comfy", 0.1)
    with patch(
        "tools.compatibility.host.urlopen",
        side_effect=[
            BadStatusLine("GET /api/system_stats HTTP/1.1"),
            io.BytesIO(b'{"system": {}}'),
        ],
    ) as read:
        wait_for_host(process, "http://127.0.0.1:5000")
    assert read.call_count == 2
    assert all(
        call.args[0] == "http://127.0.0.1:5000/api/system_stats"
        for call in read.call_args_list
    )
    process.wait.assert_called_once_with(timeout=0.1)


def test_process_exit_stops_readiness_without_contacting_another_listener() -> None:
    process = Mock(returncode=7)
    process.poll.return_value = 7
    with (
        patch("tools.compatibility.host.urlopen") as read,
        pytest.raises(RuntimeError, match="Host exited with 7"),
    ):
        wait_for_host(process, "http://127.0.0.1:5000")
    read.assert_not_called()
